import { Inject, Injectable, Logger, type OnModuleInit } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { Readable } from "node:stream";
import type { BackupOutcome, BackupState, Env } from "@dm/schemas";
import { ENV } from "../config/env.js";
import { StorageService } from "../assets/storage.service.js";
import { SettingsService } from "../settings/settings.service.js";
import { TRASH_PREFIX } from "../assets/trash.js";
import { BackupLayout, backupStamp } from "./layout.js";
import { pickLatestBackup, planMirror, planRetention, planTrashPurge } from "./backup-rules.js";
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

/** A second run asked for while one runs: refused, the first one goes on. */
export class BackupRunningError extends Error {
  constructor() {
    super("A backup is already running");
    this.name = "BackupRunningError";
  }
}

/** An instance with no backup bucket: the scheduled run never starts. */
export class BackupsNotConfiguredError extends Error {
  constructor() {
    super("Backups are not configured: BACKUP_S3_BUCKET is empty");
    this.name = "BackupsNotConfiguredError";
  }
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The scheduled backup (backups-and-restore capability). One run, in the
 * order of design decision 6: the dump, the asset mirror, the completion
 * marker — from there the run is a backup — then the cleanup, the trash
 * purge and the retention. Nothing is destroyed before the marker: a run
 * that fails earlier leaves the previous backups and the trash intact,
 * and says why in the last run's outcome.
 */
@Injectable()
export class BackupsService implements OnModuleInit {
  private readonly logger = new Logger(BackupsService.name);
  private running = false;

  constructor(
    @Inject(ENV) private readonly env: BackupsEnv,
    private readonly storage: StorageService,
    private readonly settings: SettingsService,
    @Inject(DUMP_DATABASE) private readonly dump: DumpFn,
  ) {}

  /** Whether the scheduled backup runs on this instance. */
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
   * nothing while a run is going. The outcome is in the last run's
   * record and the logs — a failed run never takes the process down.
   */
  @Cron(SCHEDULE)
  async scheduledRun(): Promise<void> {
    if (!this.configured) return;
    if (this.running) {
      this.logger.warn("Scheduled backup skipped: the previous run is still going");
      return;
    }
    this.logger.log(outcomeLine(await this.runBackup()));
  }

  /**
   * One run. Refused while another is going, and on an instance without
   * a backup bucket. Resolves with the outcome — failed runs included,
   * they are data for the administrator, not faults of the caller.
   */
  async runBackup(): Promise<BackupOutcome> {
    if (!this.configured) throw new BackupsNotConfiguredError();
    if (this.running) throw new BackupRunningError();
    this.running = true;
    try {
      return await this.run();
    } finally {
      this.running = false;
    }
  }

  /**
   * The runbook's rule: the newest dump that has its completion marker,
   * or nothing. The documented restore restores the one returned here.
   */
  async selectLatestBackup(): Promise<{ stamp: string; key: string } | null> {
    const layout = new BackupLayout(this.env.BACKUP_S3_PREFIX);
    return pickLatestBackup(await this.storage.listObjects(this.bucket(), layout.db), layout);
  }

  /**
   * What the admin panel shows (design decision 7): read from the
   * database alone, so an unconfigured instance — or one whose store is
   * unreachable — still answers.
   */
  async state(): Promise<BackupState> {
    return {
      configured: this.configured,
      lastRun: await this.settings.getLastBackup(),
      keep: this.env.BACKUP_KEEP,
      schedule: this.env.BACKUP_CRON,
    };
  }

  private bucket(): string {
    return this.env.BACKUP_S3_BUCKET;
  }

  private async run(): Promise<BackupOutcome> {
    const bucket = this.bucket();
    const layout = new BackupLayout(this.env.BACKUP_S3_PREFIX);
    // The trash purge decides against this instant: it was taken before
    // the dump, so nothing the dump references was in the trash yet.
    const startedAt = new Date();
    const stamp = backupStamp(startedAt);
    const outcome: BackupOutcome = { at: startedAt.toISOString(), status: "failed" };

    try {
      await this.storage.ensureBucket(bucket);
      // 1. The dump: the records come first, they reference the assets.
      outcome.dbBytes = (
        await this.storage.putStream(bucket, layout.dump(stamp), this.dump(this.env.DATABASE_URL))
      ).bytes;
      // 2. The asset mirror.
      outcome.assetsCopied = await this.mirrorAssets(bucket, layout);
      // 3. The completion marker: from here the run is a backup.
      await this.storage.put(bucket, layout.marker(stamp), {
        stream: Readable.from([Buffer.alloc(0)]),
        contentLength: 0,
      });
      outcome.status = "ok";
    } catch (error) {
      outcome.error = reason(error);
      await this.record(outcome);
      this.logger.error(`Backup failed before its marker: ${outcome.error}`);
      return outcome;
    }

    // 4. The cleanup, after the marker. A step that fails here does not
    // unmake the backup: it is reported beside it, and the next run
    // redoes it — both steps are idempotent.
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
    return outcome;
  }

  /**
   * Copies to the mirror every object of the asset bucket it lacks —
   * the store moves the bytes (design decision 4). Resolves with the
   * number of objects copied.
   */
  private async mirrorAssets(bucket: string, layout: BackupLayout): Promise<number> {
    const assetBucket = this.env.S3_BUCKET;
    const [sources, mirrored] = await Promise.all([
      this.storage.listKeys(assetBucket),
      this.storage.listObjects(bucket, layout.assets),
    ]);
    const plan = planMirror(sources, new Set(mirrored.map((object) => object.key)), layout);
    // One copy at a time: the store does the work, the run is in no
    // hurry, and a store under a burst answers errors (S9382).
    for (const { source, target } of plan) {
      await this.storage.copy(
        { bucket: assetBucket, key: source },
        { bucket, key: target },
      ); // NOSONAR
    }
    return plan.length;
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

  /** Applies the retention; resolves with the dumps deleted. */
  private async applyRetention(
    bucket: string,
    layout: BackupLayout,
    currentStamp: string,
  ): Promise<number> {
    const doomed = planRetention(
      await this.storage.listObjects(bucket, layout.db),
      this.env.BACKUP_KEEP,
      currentStamp,
      layout,
    );
    for (const key of doomed) await this.storage.delete(bucket, key); // NOSONAR
    return doomed.filter((key) => key.endsWith(".dump")).length;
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
    `Backup complete: ${outcome.dbBytes} bytes dumped, ${outcome.assetsCopied} asset(s) mirrored` +
    cleanup
  );
}
