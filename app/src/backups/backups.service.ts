import { Inject, Injectable, Logger, type OnModuleInit } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { Readable } from "node:stream";
import type { BackupKind, BackupOutcome, BackupState, Env, ManualBackup } from "@dm/schemas";
import { ENV } from "../config/env.js";
import { StorageService } from "../assets/storage.service.js";
import { SettingsService } from "../settings/settings.service.js";
import { TRASH_PREFIX } from "../assets/trash.js";
import { BackupLayout, backupEntries, backupStamp, stampOf } from "./layout.js";
import { pickLatestBackup, planRetention, planTrashPurge } from "./backup-rules.js";
import { archiveStream, planArchive, scratchDirectory, spoolDump } from "./archive.js";
import { APPLIED_SCHEMA, manifestOf, type SchemaTagFn } from "./manifest.js";
import { DUMP_DATABASE, type DumpFn } from "./dump.js";

/**
 * The schedule of the run. A decorator's argument is read when the class
 * is defined, before the parsed configuration exists: the expression is
 * taken from the process environment here — the same variable
 * `env.BACKUP_CRON` parses, and the one the backup state reports. An
 * expression the scheduler cannot read stops the application at start.
 */
const SCHEDULE = process.env.BACKUP_CRON || "0 3 * * *";

export type BackupsEnv = Pick<
  Env,
  | "DATABASE_URL"
  | "S3_BUCKET"
  | "BACKUP_S3_BUCKET"
  | "BACKUP_S3_PREFIX"
  | "BACKUP_KEEP"
  | "BACKUP_CRON"
>;

/** A second backup asked for while one runs: refused, the first one goes on. */
export class BackupRunningError extends Error {
  constructor() {
    super("A backup is already running");
    this.name = "BackupRunningError";
  }
}

/** An instance with no backup bucket: no backup ever runs. */
export class BackupsNotConfiguredError extends Error {
  constructor() {
    super("Backups are not configured: BACKUP_S3_BUCKET is empty");
    this.name = "BackupsNotConfiguredError";
  }
}

/** A backup on demand the store does not hold. */
export class ManualBackupNotFoundError extends Error {
  constructor(readonly stamp: string) {
    super(`No backup on demand is stored under "${stamp}"`);
    this.name = "ManualBackupNotFoundError";
  }
}

/** What the tab shows of a backup on demand a restart interrupted. */
export const INTERRUPTED = "Interrupted: the application stopped while the backup ran";

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The backups (backups-and-restore, on-demand-backup). One run, of one
 * kind — scheduled, or on demand from the administrator — in the order
 * of design decision 6: the archive (the manifest, the dump, then the
 * images), the completion marker — from there the run is a backup —
 * then, for a scheduled run, the cleanup: the trash purge and the
 * retention. Nothing is destroyed before the marker: a run that fails
 * earlier leaves the previous backups and the trash intact, and says
 * why. A backup on demand destroys nothing: it is a backup, not the
 * maintenance of the store.
 */
@Injectable()
export class BackupsService implements OnModuleInit {
  private readonly logger = new Logger(BackupsService.name);
  private running = false;
  /** The stamps of the backups on demand under way, in this process. */
  private readonly underWay = new Set<string>();

  constructor(
    @Inject(ENV) private readonly env: BackupsEnv,
    private readonly storage: StorageService,
    private readonly settings: SettingsService,
    @Inject(DUMP_DATABASE) private readonly dump: DumpFn,
    @Inject(APPLIED_SCHEMA) private readonly schemaTag: SchemaTagFn,
  ) {}

  /** Whether backups run on this instance. */
  get configured(): boolean {
    return this.env.BACKUP_S3_BUCKET !== "";
  }

  onModuleInit(): void {
    if (!this.configured) {
      this.logger.warn("Backups are not configured: set BACKUP_S3_BUCKET to run them");
      return;
    }
    this.logger.log(
      `Backups: database and assets to "${this.env.BACKUP_S3_BUCKET}/${this.env.BACKUP_S3_PREFIX}" at "${SCHEDULE}", keeping ${this.env.BACKUP_KEEP}`,
    );
  }

  /**
   * The scheduled entry point: nothing on an instance without a bucket,
   * nothing while a backup is going. The outcome is in the last run's
   * record and the logs — a failed run never takes the process down.
   */
  @Cron(SCHEDULE)
  async scheduledRun(): Promise<void> {
    if (!this.configured) return;
    if (this.running) {
      this.logger.warn("Scheduled backup skipped: a backup is still running");
      return;
    }
    this.logger.log(outcomeLine(await this.runBackup("scheduled")));
  }

  /**
   * Starts a backup on demand and answers with its stamp at once: the
   * run goes on in the background, and its state is read from the
   * store. Refused while a backup is going, and on an instance without
   * a backup bucket.
   */
  startBackupOnDemand(): string {
    if (!this.configured) throw new BackupsNotConfiguredError();
    if (this.running) throw new BackupRunningError();
    const stamp = backupStamp(new Date());
    this.underWay.add(stamp);
    void this.runBackup("manual", stamp).finally(() => this.underWay.delete(stamp));
    return stamp;
  }

  /**
   * One run, of one kind. Refused while another is going, and on an
   * instance without a backup bucket. Resolves with the outcome — failed
   * runs included, they are data for the administrator, not faults of
   * the caller.
   */
  async runBackup(kind: BackupKind = "scheduled", stamp = backupStamp(new Date())): Promise<BackupOutcome> {
    if (!this.configured) throw new BackupsNotConfiguredError();
    if (this.running) throw new BackupRunningError();
    this.running = true;
    try {
      return await this.run(kind, stamp);
    } finally {
      this.running = false;
    }
  }

  /**
   * The runbook's rule: the newest scheduled backup that has its
   * completion marker, or nothing. The documented restore restores the
   * one returned here.
   */
  async selectLatestBackup(): Promise<{ stamp: string; key: string } | null> {
    const layout = new BackupLayout(this.env.BACKUP_S3_PREFIX);
    return pickLatestBackup(await this.storage.listObjects(this.bucket(), layout.scheduled), layout);
  }

  /**
   * The backups on demand, the newest first, each as the tab lists it
   * (design decision 5): ready once its marker stands beside its
   * archive, failed with the reason of its record — or of a restart
   * that cut it —, running while its run is under way in this process.
   * An archive reaches the store only once it is whole: a run that has
   * just begun is listed from the runs this process knows, not from the
   * store. A restart forgets them, and an archive it left without a
   * marker reads as interrupted.
   */
  async manualBackups(): Promise<ManualBackup[]> {
    const bucket = this.bucket();
    const layout = new BackupLayout(this.env.BACKUP_S3_PREFIX);
    const { archives, markers, failures } = backupEntries(
      await this.storage.listObjects(bucket, layout.manual),
      layout.manual,
    );
    const backups: ManualBackup[] = [];
    for (const [stamp, key] of archives) {
      if (markers.has(stamp)) {
        backups.push({ stamp, state: "ready", size: (await this.storage.head(bucket, key)).size });
      } else if (failures.has(stamp)) {
        backups.push({ stamp, state: "failed", error: await this.failureReason(bucket, failures.get(stamp)!) });
      } else if (this.underWay.has(stamp)) {
        backups.push({ stamp, state: "running" });
      } else {
        backups.push({ stamp, state: "failed", error: INTERRUPTED });
      }
    }
    for (const stamp of this.underWay) {
      if (!archives.has(stamp)) backups.push({ stamp, state: "running" });
    }
    // A run that failed before its archive reached the store left its record
    // alone: it is listed all the same, or the administrator would never
    // learn why nothing came of the request.
    for (const [stamp, key] of failures) {
      if (!archives.has(stamp)) {
        backups.push({ stamp, state: "failed", error: await this.failureReason(bucket, key) });
      }
    }
    return backups.sort((a, b) => (a.stamp < b.stamp ? 1 : a.stamp > b.stamp ? -1 : 0));
  }

  /**
   * What the admin panel shows (design decision 7): the scheduled half
   * is read from the database alone, so an instance whose store is
   * unreachable still answers it; the backups on demand are read from
   * the store.
   */
  async state(): Promise<BackupState> {
    return {
      configured: this.configured,
      lastRun: await this.settings.getLastBackup(),
      keep: this.env.BACKUP_KEEP,
      schedule: this.env.BACKUP_CRON,
      manual: this.configured ? await this.manualBackups() : [],
    };
  }

  /** Opens a ready backup on demand for download. */
  async openBackupOnDemand(stamp: string): Promise<Readable> {
    if (stampOf(stamp) === null) throw new ManualBackupNotFoundError(stamp);
    const bucket = this.bucket();
    const layout = new BackupLayout(this.env.BACKUP_S3_PREFIX);
    if (!(await this.storage.exists(bucket, layout.marker("manual", stamp)))) {
      throw new ManualBackupNotFoundError(stamp);
    }
    return (await this.storage.get(bucket, layout.archive("manual", stamp))).body;
  }

  /**
   * Deletes a backup on demand — its archive and whichever of its
   * marker or its failure record stands beside it.
   */
  async deleteBackupOnDemand(stamp: string): Promise<void> {
    if (stampOf(stamp) === null) throw new ManualBackupNotFoundError(stamp);
    const bucket = this.bucket();
    const layout = new BackupLayout(this.env.BACKUP_S3_PREFIX);
    const key = layout.archive("manual", stamp);
    // A failed run leaves a record and seldom an archive: either is the backup.
    const kept = await Promise.all(
      [key, layout.failure("manual", stamp)].map((name) => this.storage.exists(bucket, name)),
    );
    if (!kept.some(Boolean)) throw new ManualBackupNotFoundError(stamp);
    for (const name of [key, layout.marker("manual", stamp), layout.failure("manual", stamp)]) {
      // Removing a missing key is a no-op: the two records rarely both stand.
      await this.storage.delete(bucket, name);
    }
  }

  private bucket(): string {
    return this.env.BACKUP_S3_BUCKET;
  }

  /** The reason a failure record holds; the record itself when it reads otherwise. */
  private async failureReason(bucket: string, key: string): Promise<string> {
    const stored = await this.storage.get(bucket, key);
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of stored.body) chunks.push(chunk as Buffer);
      const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { error?: unknown };
      return typeof parsed.error === "string" ? parsed.error : "Failed: no reason was recorded";
    } catch {
      return "Failed: its record could not be read";
    } finally {
      stored.close();
    }
  }

  private async run(kind: BackupKind, stamp: string): Promise<BackupOutcome> {
    const bucket = this.bucket();
    const layout = new BackupLayout(this.env.BACKUP_S3_PREFIX);
    // The trash purge decides against this instant: it was taken before
    // the dump, so nothing the dump references was in the trash yet.
    const startedAt = stampOf(stamp) ?? new Date();
    const outcome: BackupOutcome = { at: startedAt.toISOString(), status: "failed", kind };

    // 1 to 3. The archive, the marker: the backup itself.
    let scratch: { directory: string; release: () => Promise<void> } | undefined;
    try {
      scratch = await scratchDirectory();
      await this.storage.ensureBucket(bucket);
      // An instance that never held an image has no asset bucket yet; the
      // archive lists it all the same.
      await this.storage.ensureBucket(this.env.S3_BUCKET);
      // The dump first — the records come first, they reference the
      // assets — spooled to learn its size before its header is written.
      const dump = await spoolDump(this.dump(this.env.DATABASE_URL), scratch.directory);
      // The images as the bucket holds them once the dump is taken: one
      // deleted since stands in the trash, under its original key.
      const objects = planArchive(await this.storage.listKeys(this.env.S3_BUCKET));
      const { bytes } = await this.storage.putStream(
        bucket,
        layout.archive(kind, stamp),
        archiveStream({
          manifest: manifestOf(kind, startedAt, await this.schemaTag(this.env.DATABASE_URL)),
          dump,
          objects,
          open: (source) => this.storage.get(this.env.S3_BUCKET, source),
        }),
      );
      outcome.archiveBytes = bytes;
      outcome.assetsArchived = objects.length;
      await this.storage.put(bucket, layout.marker(kind, stamp), {
        stream: Readable.from([Buffer.alloc(0)]),
        contentLength: 0,
      });
      outcome.status = "ok";
    } catch (error) {
      outcome.error = reason(error);
      await this.recordFailure(kind, stamp, outcome);
      this.logger.error(`Backup (${kind}) failed before its marker: ${outcome.error}`);
      return outcome;
    } finally {
      await scratch?.release();
    }

    // 4. The cleanup, after the marker, for a scheduled run only. A step
    // that fails here does not unmake the backup: it is reported beside
    // it, and the next run redoes it — both steps are idempotent.
    if (kind === "scheduled") {
      const failed: string[] = [];
      const cleanup = async (step: string, run: () => Promise<void>): Promise<void> => {
        try {
          await run();
        } catch (error) {
          failed.push(`${step}: ${reason(error)}`);
          this.logger.error(`Backup cleanup failed (${step}): ${reason(error)}`);
        }
      };
      await cleanup("trash purge", async () => {
        outcome.trashedDestroyed = await this.purgeTrash(startedAt);
      });
      await cleanup("retention", async () => {
        outcome.backupsPruned = await this.applyRetention(bucket, layout, stamp);
      });
      if (failed.length > 0) outcome.cleanupError = failed.join("; ");
      await this.record(outcome);
    }
    return outcome;
  }

  /**
   * Where a failed run says so: a scheduled one in the last run's
   * record, one on demand in a failure record beside its archive. The
   * record is the administrator's to read — its own failure is logged,
   * never turned into a failure of the run.
   */
  private async recordFailure(
    kind: BackupKind,
    stamp: string,
    outcome: BackupOutcome,
  ): Promise<void> {
    const layout = new BackupLayout(this.env.BACKUP_S3_PREFIX);
    if (kind === "scheduled") {
      await this.record(outcome);
      return;
    }
    try {
      const body = Buffer.from(JSON.stringify(outcome));
      await this.storage.put(this.bucket(), layout.failure("manual", stamp), {
        stream: Readable.from([body]),
        contentLength: body.length,
      });
    } catch (error) {
      this.logger.error(`Could not record the failed backup on demand: ${reason(error)}`);
    }
  }

  /** Destroys the trash objects trashed before the run began. */
  private async purgeTrash(startedAt: Date): Promise<number> {
    const assetBucket = this.env.S3_BUCKET;
    const doomed = planTrashPurge(
      await this.storage.listObjects(assetBucket, TRASH_PREFIX),
      startedAt,
    );
    for (const key of doomed) await this.storage.delete(assetBucket, key); // NOSONAR
    return doomed.length;
  }

  /** Applies the retention to the scheduled backups; resolves with the archives deleted. */
  private async applyRetention(
    bucket: string,
    layout: BackupLayout,
    currentStamp: string,
  ): Promise<number> {
    const doomed = planRetention(
      await this.storage.listObjects(bucket, layout.scheduled),
      this.env.BACKUP_KEEP,
      currentStamp,
      layout,
    );
    for (const key of doomed) await this.storage.delete(bucket, key); // NOSONAR
    return doomed.filter((key) => key.endsWith(".tar")).length;
  }

  private async record(outcome: BackupOutcome): Promise<void> {
    try {
      await this.settings.recordLastBackup(outcome);
    } catch (error) {
      // The run happened whatever became of its record: the outcome is
      // returned and logged, never turned into a failure of the run.
      this.logger.error(`Could not record the last backup's outcome: ${reason(error)}`);
    }
  }
}

/** One log line for one run: what it did, or why it failed. */
function outcomeLine(outcome: BackupOutcome): string {
  if (outcome.status === "failed") return `Backup failed: ${outcome.error}`;
  const cleanup = outcome.cleanupError === undefined ? "" : ` — cleanup failed: ${outcome.cleanupError}`;
  return (
    `Backup complete: ${outcome.archiveBytes} bytes archived, ${outcome.assetsArchived} asset(s) included` +
    cleanup
  );
}
