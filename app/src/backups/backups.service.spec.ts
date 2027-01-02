import { Logger } from "@nestjs/common";
import { Readable } from "node:stream";
import { afterAll, describe, expect, it, vi } from "vitest";
import type { BackupOutcome } from "@dm/schemas";
import type { PutBody, StoredObject, StoredObjectInfo, StorageService } from "../assets/storage.service.js";
import type { SettingsService } from "../settings/settings.service.js";
import { entryBytes, readTar } from "../testing/tar.js";
import {
  BackupRunningError,
  BackupsNotConfiguredError,
  BackupsService,
  INTERRUPTED,
  ManualBackupNotFoundError,
  type BackupsEnv,
} from "./backups.service.js";
import { DUMP_ENTRY, MANIFEST_ENTRY } from "./archive.js";
import { BackupLayout, backupStamp } from "./layout.js";

/**
 * The run on an in-memory store (on-demand-backup, tasks 3.1, 3.2, 3.3
 * and 3.5): the order of the steps — each one asserts the effect of the
 * one before it — the outcome recorded for each kind, the runs that are
 * refused, and the state of the backups on demand.
 */
const ASSETS = "dm-assistant";
const BACKUP = "dm-assistant-backups";
const SCHEMA = "0018_hierarchy_slug_prefix";
const layout = new BackupLayout("dm-assistant");

type Stored = { body: Buffer; at: Date };

/** A step of the run the spec makes fail. */
type Step = "archive" | "image" | "marker" | "purge" | "retention";

class FakeStore {
  /** Every call, in order: `<operation>:<bucket>/<key>`. */
  readonly calls: string[] = [];
  readonly buckets = new Map<string, Map<string, Stored>>();
  /** Set by a spec: the next call of that step throws `message`. */
  failing: { step: Step; message: string } | null = null;
  /** The bodies the store handed over: a marker checks they were all read. */
  readonly handed: string[] = [];

  private objects(bucket: string): Map<string, Stored> {
    let objects = this.buckets.get(bucket);
    if (objects === undefined) {
      objects = new Map();
      this.buckets.set(bucket, objects);
    }
    return objects;
  }

  /** An object seeded by a spec: dated at the epoch, before any run. */
  seed(bucket: string, key: string, body = "x", at = new Date(0)): void {
    this.objects(bucket).set(key, { body: Buffer.from(body), at });
  }

  keys(bucket: string, prefix = ""): string[] {
    return [...this.buckets.get(bucket)?.keys() ?? []].filter((key) => key.startsWith(prefix));
  }

  body(bucket: string, key: string): Buffer | undefined {
    return this.buckets.get(bucket)?.get(key)?.body;
  }

  /** The keys a run wrote, in the order it wrote them. */
  written(bucket: string): string[] {
    return [...this.buckets.get(bucket) ?? []]
      .filter(([, { at }]) => at.getTime() > 0)
      .map(([key]) => key);
  }

  /** The completion markers a run wrote. */
  markers(): string[] {
    return this.written(BACKUP).filter((key) => key.endsWith(".ok"));
  }

  private fail(step: Step): void {
    if (this.failing?.step === step) {
      const { message } = this.failing;
      this.failing = null;
      throw new Error(message);
    }
  }

  async ensureBucket(bucket: string): Promise<void> {
    this.calls.push(`ensure:${bucket}`);
    this.objects(bucket);
  }

  async putStream(bucket: string, key: string, body: Readable): Promise<{ bytes: number }> {
    this.calls.push(`putStream:${bucket}/${key}`);
    // The bucket was ensured before the archive's first byte.
    expect(this.calls).toContain(`ensure:${bucket}`);
    const bytes = await readAll(body);
    this.fail("archive");
    this.objects(bucket).set(key, { body: bytes, at: new Date() });
    return { bytes: bytes.length };
  }

  async put(bucket: string, key: string, body: PutBody): Promise<void> {
    this.calls.push(`put:${bucket}/${key}`);
    const bytes = await readAll(body.stream);
    if (key.endsWith(".ok")) {
      // The marker comes once the archive holds every image: never before.
      const archive = this.body(bucket, key.replace(/\.ok$/, ".tar"));
      expect(archive).toBeDefined();
      for (const { name } of readTar(archive!)) {
        // The manifest and the dump come from the run; the images from the store.
        if (name !== MANIFEST_ENTRY && name !== DUMP_ENTRY) expect(this.handed).toContain(name);
      }
      this.fail("marker");
    }
    this.objects(bucket).set(key, { body: bytes, at: new Date() });
  }

  async get(bucket: string, key: string): Promise<StoredObject> {
    this.calls.push(`get:${bucket}/${key}`);
    const stored = this.objects(bucket).get(key);
    if (stored === undefined) throw new Error(`NoSuchKey: ${key}`);
    this.fail("image");
    const body = Readable.from([stored.body]);
    const name = key.replace(/^trash\//u, "");
    this.handed.push(name);
    return { body, etag: undefined, size: stored.body.length, close: () => body.destroy() };
  }

  async head(bucket: string, key: string): Promise<{ size: number; etag: string | undefined }> {
    this.calls.push(`head:${bucket}/${key}`);
    return { size: this.objects(bucket).get(key)?.body.length ?? 0, etag: undefined };
  }

  async exists(bucket: string, key: string): Promise<boolean> {
    this.calls.push(`exists:${bucket}/${key}`);
    return this.objects(bucket).has(key);
  }

  async delete(bucket: string, key: string): Promise<void> {
    this.calls.push(`delete:${bucket}/${key}`);
    // Nothing is destroyed before the marker of a run stands.
    expect(this.markers().length).toBeGreaterThan(0);
    this.buckets.get(bucket)?.delete(key);
  }

  async listKeys(bucket: string): Promise<string[]> {
    return (await this.listObjects(bucket)).map((object) => object.key);
  }

  async listObjects(bucket: string, prefix = ""): Promise<StoredObjectInfo[]> {
    this.calls.push(`list:${bucket}?prefix=${prefix}`);
    if (bucket === ASSETS && prefix === "trash/") this.fail("purge");
    if (bucket === BACKUP && prefix === layout.scheduled) this.fail("retention");
    return [...this.buckets.get(bucket) ?? []]
      .filter(([key]) => key.startsWith(prefix))
      .map(([key, { at }]) => ({ key, lastModified: at }));
  }
}

class FakeSettings {
  readonly recorded: BackupOutcome[] = [];

  constructor(private readonly store: FakeStore) {}

  async getLastBackup(): Promise<BackupOutcome | null> {
    return this.recorded.at(-1) ?? null;
  }

  async recordLastBackup(outcome: BackupOutcome): Promise<void> {
    this.store.calls.push("record");
    // A run recorded as a backup has its marker: the marker precedes
    // the record, as it precedes everything that destroys.
    if (outcome.status === "ok") expect(this.store.markers().length).toBeGreaterThan(0);
    this.recorded.push(outcome);
  }
}

async function readAll(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

function harness(options: { backupBucket?: string; keep?: number } = {}) {
  const store = new FakeStore();
  const settings = new FakeSettings(store);
  const dumped: string[] = [];
  let dump = (url: string): Readable => {
    dumped.push(url);
    return Readable.from([Buffer.from("PGDMP-the-dump")]);
  };
  const env: BackupsEnv = {
    DATABASE_URL: "postgres://dm:dm@db:5432/dm_assistant",
    S3_BUCKET: ASSETS,
    BACKUP_S3_BUCKET: options.backupBucket ?? BACKUP,
    BACKUP_S3_PREFIX: "dm-assistant",
    BACKUP_KEEP: options.keep ?? 14,
    BACKUP_CRON: "0 3 * * *",
  };
  const asked: string[] = [];
  const service = new BackupsService(
    env,
    store as unknown as StorageService,
    settings as unknown as SettingsService,
    (url) => dump(url),
    async (url) => {
      asked.push(url);
      return SCHEMA;
    },
  );
  return { store, settings, service, dumped, asked, setDump: (next: typeof dump) => void (dump = next) };
}

/** The calls of a run in the order the design fixes (decision 6). */
function inOrder(calls: string[], ...patterns: RegExp[]): void {
  let from = 0;
  for (const pattern of patterns) {
    const index = calls.slice(from).findIndex((call) => pattern.test(call));
    expect(index, `${pattern} after the previous step`).toBeGreaterThanOrEqual(0);
    from += index + 1;
  }
}

/** `count` marked scheduled backups of earlier days, left by earlier runs. */
function seedMarkedBackups(store: FakeStore, count: number): void {
  for (let day = 1; day <= count; day += 1) {
    const stamp = backupStamp(new Date(Date.UTC(2026, 11, day, 3)));
    store.seed(BACKUP, layout.archive("scheduled", stamp), "TAR-earlier");
    store.seed(BACKUP, layout.marker("scheduled", stamp), "");
  }
}

/** Two objects of a live asset, and one trashed before any run. */
function seedAssets(store: FakeStore): void {
  store.seed(ASSETS, "assets/a/original", "A-original");
  store.seed(ASSETS, "assets/a/thumbnail.webp", "A-thumb");
  store.seed(ASSETS, "trash/assets/old/original", "OLD-original");
}

const stampOn = (day: number, hour = 3): string => backupStamp(new Date(Date.UTC(2027, 0, day, hour)));

describe("BackupsService", () => {
  const log = vi.spyOn(Logger.prototype, "log").mockImplementation(() => undefined);
  const warn = vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
  const error = vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
  afterAll(() => {
    log.mockRestore();
    warn.mockRestore();
    error.mockRestore();
  });

  describe("an instance without a backup bucket", () => {
    it("never runs, and says so at startup", async () => {
      const { service, store, settings, dumped } = harness({ backupBucket: "" });

      service.onModuleInit();
      await service.scheduledRun();

      expect(service.configured).toBe(false);
      expect(dumped).toEqual([]);
      expect(store.calls).toEqual([]);
      expect(settings.recorded).toEqual([]);
      expect(warn).toHaveBeenCalledWith(expect.stringMatching(/Backups are not configured/));
    });

    it("refuses a run asked for directly, and one on demand, naming the variable", async () => {
      const { service } = harness({ backupBucket: "" });
      await expect(service.runBackup()).rejects.toBeInstanceOf(BackupsNotConfiguredError);
      expect(() => service.startBackupOnDemand()).toThrow(BackupsNotConfiguredError);
    });

    it("lists no backup on demand, and asks the store nothing", async () => {
      const { service, store } = harness({ backupBucket: "" });
      expect((await service.state()).manual).toEqual([]);
      expect(store.calls).toEqual([]);
    });
  });

  it("says its schedule at startup when configured", () => {
    const { service } = harness();
    service.onModuleInit();
    expect(service.configured).toBe(true);
    const announced = log.mock.calls.flat().find((arg) => typeof arg === "string" && arg.startsWith("Backups:"));
    expect(announced).toBe(
      `Backups: database and assets to "${BACKUP}/dm-assistant" at "0 3 * * *", keeping 14`,
    );
  });

  describe("a scheduled run", () => {
    it("runs its steps in order: archive, marker, then the cleanup, then the record", async () => {
      const { service, store, settings, dumped, asked } = harness();
      seedAssets(store);
      seedMarkedBackups(store, 2);

      const outcome = await service.runBackup();

      expect(outcome).toEqual({
        at: expect.any(String),
        status: "ok",
        kind: "scheduled",
        archiveBytes: expect.any(Number),
        assetsArchived: 3,
        trashedDestroyed: 1,
        backupsPruned: 0,
      });
      expect(dumped).toEqual(["postgres://dm:dm@db:5432/dm_assistant"]);
      expect(asked).toEqual(["postgres://dm:dm@db:5432/dm_assistant"]);
      // Each step follows the one it depends on.
      inOrder(
        store.calls,
        /^ensure:/,
        /^putStream:.*\.tar$/,
        /^put:.*\.ok$/,
        /^list:dm-assistant\?prefix=trash\/$/,
        /^delete:dm-assistant\/trash\//,
        /^list:dm-assistant-backups\?prefix=dm-assistant\/scheduled\/$/,
        /^record$/,
      );
      // The marker stands beside the archive, empty.
      const written = store.written(BACKUP);
      expect(written).toHaveLength(2);
      const [archive] = written.filter((key) => key.endsWith(".tar"));
      const [marker] = written.filter((key) => key.endsWith(".ok"));
      expect(archive).toBe(layout.archive("scheduled", backupStamp(new Date(outcome.at))));
      expect(marker).toBe(layout.marker("scheduled", backupStamp(new Date(outcome.at))));
      expect(store.body(BACKUP, marker!)).toEqual(Buffer.alloc(0));
      expect(settings.recorded).toEqual([outcome]);
    });

    it("archives the manifest, the dump, then every image — the trashed one under its original key", async () => {
      const { service, store } = harness();
      seedAssets(store);

      await service.runBackup();

      const bytes = store.body(BACKUP, store.written(BACKUP)[0]!)!;
      const entries = readTar(bytes);
      expect(entries.map((entry) => entry.name)).toEqual([
        MANIFEST_ENTRY,
        DUMP_ENTRY,
        "assets/a/original",
        "assets/a/thumbnail.webp",
        "assets/old/original",
      ]);
      expect(JSON.parse(entryBytes(bytes, entries[0]!).toString("utf8"))).toMatchObject({
        format: 1,
        kind: "scheduled",
        schema: SCHEMA,
      });
      expect(entryBytes(bytes, entries[1]!).toString()).toBe("PGDMP-the-dump");
      expect(entryBytes(bytes, entries[4]!).toString()).toBe("OLD-original");
    });

    it("archives every image again at each run: nothing is shared between two archives", async () => {
      const { service, store } = harness();
      seedAssets(store);

      await service.runBackup();
      await service.runBackup();

      const archives = store.keys(BACKUP).filter((key) => key.endsWith(".tar"));
      expect(archives).toHaveLength(2);
      const [first, second] = store.written(BACKUP).filter((key) => key.endsWith(".tar"));
      // The first holds the trashed object; its purge removed it, so the
      // second holds the two live objects — and every image still stands.
      expect(readTar(store.body(BACKUP, first!)!)).toHaveLength(5);
      expect(readTar(store.body(BACKUP, second!)!).map((entry) => entry.name)).toEqual([
        MANIFEST_ENTRY,
        DUMP_ENTRY,
        "assets/a/original",
        "assets/a/thumbnail.webp",
      ]);
      expect(store.keys(BACKUP, layout.manual)).toEqual([]);
    });

    it("applies the retention to the scheduled backups alone", async () => {
      const { service, store } = harness({ keep: 1 });
      seedMarkedBackups(store, 3);
      store.seed(BACKUP, layout.archive("manual", stampOn(1)), "TAR-manual");
      store.seed(BACKUP, layout.marker("manual", stampOn(1)), "");

      const outcome = await service.runBackup();

      expect(outcome.backupsPruned).toBe(3);
      expect(store.keys(BACKUP, layout.scheduled).filter((key) => key.endsWith(".tar"))).toHaveLength(1);
      expect(store.keys(BACKUP, layout.manual)).toHaveLength(2);
    });

    it("says why it failed before its marker, destroys nothing, and leaves no archive to trust", async () => {
      const { service, store, settings } = harness();
      seedAssets(store);
      seedMarkedBackups(store, 2);
      store.failing = { step: "image", message: "store down" };

      const outcome = await service.runBackup();

      expect(outcome).toMatchObject({ status: "failed", kind: "scheduled", error: "store down" });
      expect(store.markers()).toEqual([]);
      expect(store.calls.filter((call) => call.startsWith("delete:"))).toEqual([]);
      // The store took no archive of a run that failed while building it.
      expect(store.keys(BACKUP, layout.scheduled).filter((key) => key.endsWith(".tar"))).toHaveLength(2);
      // A scheduled failure is the last run's record, never a side record.
      expect(settings.recorded).toEqual([outcome]);
      expect(store.keys(BACKUP, layout.manual)).toEqual([]);
    });

    it("reports a cleanup that fails beside a complete backup", async () => {
      const { service, store, settings } = harness();
      seedAssets(store);
      store.failing = { step: "purge", message: "purge refused" };

      const outcome = await service.runBackup();

      expect(outcome).toMatchObject({ status: "ok", cleanupError: "trash purge: purge refused" });
      expect(store.markers()).toHaveLength(1);
      expect(settings.recorded).toEqual([outcome]);
    });
  });

  describe("a backup on demand", () => {
    it("is the same archive under manual/, and destroys nothing", async () => {
      const { service, store, settings } = harness({ keep: 1 });
      seedAssets(store);
      seedMarkedBackups(store, 5);

      const outcome = await service.runBackup("manual");

      expect(outcome).toMatchObject({ status: "ok", kind: "manual", assetsArchived: 3 });
      const stored = store.keys(BACKUP, layout.manual).sort();
      expect(stored.map((key) => key.slice(-3))).toEqual([".ok", "tar"]);
      const archive = store.body(BACKUP, stored[1]!)!;
      const entries = readTar(archive);
      expect(JSON.parse(entryBytes(archive, entries[0]!).toString("utf8"))).toMatchObject({ kind: "manual" });
      // No cleanup: the trashed object stays, the surplus stays.
      expect(store.calls.filter((call) => call.startsWith("delete:"))).toEqual([]);
      expect(store.keys(ASSETS, "trash/")).toEqual(["trash/assets/old/original"]);
      expect(store.keys(BACKUP, layout.scheduled)).toHaveLength(10);
      // And nothing of it goes to the last scheduled run's record.
      expect(settings.recorded).toEqual([]);
    });

    it("refuses a second run while one is going, whichever kind asks, and accepts one after", async () => {
      const { service, setDump } = harness();
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      let started = false;
      setDump(
        () =>
          Readable.from(
            (async function* () {
              started = true;
              yield Buffer.from("PGDMP");
              await gate;
              yield Buffer.from("-the-dump");
            })(),
          ),
      );
      const first = service.runBackup("manual");
      await vi.waitFor(() => expect(started).toBe(true));

      await expect(service.runBackup()).rejects.toBeInstanceOf(BackupRunningError);
      await expect(service.runBackup("manual")).rejects.toBeInstanceOf(BackupRunningError);
      expect(() => service.startBackupOnDemand()).toThrow(BackupRunningError);
      await service.scheduledRun();
      expect(warn).toHaveBeenCalledWith(expect.stringMatching(/skipped: a backup is still running/));

      release();
      expect((await first).status).toBe("ok");
      expect((await service.runBackup()).status).toBe("ok");
    });

    it("starts without waiting, and its stamp is listed running until the run is over", async () => {
      const { service, store, setDump } = harness();
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      let started = false;
      setDump(() => {
        started = true;
        return Readable.from((async function* () { await gate; yield Buffer.from("PGDMP"); })());
      });

      const stamp = service.startBackupOnDemand();

      await vi.waitFor(() => expect(started).toBe(true));
      expect(await service.manualBackups()).toEqual([{ stamp, state: "running" }]);
      release();
      await vi.waitFor(async () => {
        expect((await service.manualBackups())[0]).toMatchObject({ stamp, state: "ready" });
      });
      expect(store.keys(BACKUP, layout.manual).sort()).toEqual([
        layout.marker("manual", stamp),
        layout.archive("manual", stamp),
      ]);
    });

    it("writes its failure beside its archive, never in the last scheduled run's record", async () => {
      const { service, store, settings } = harness();
      seedAssets(store);
      store.failing = { step: "marker", message: "marker refused" };
      const stamp = stampOn(2, 10);

      const outcome = await service.runBackup("manual", stamp);

      expect(outcome).toMatchObject({ status: "failed", kind: "manual", error: "marker refused" });
      expect(JSON.parse(store.body(BACKUP, layout.failure("manual", stamp))!.toString("utf8"))).toEqual(outcome);
      // The archive reached the store, its marker did not: not a backup.
      expect(store.markers()).toEqual([]);
      expect(settings.recorded).toEqual([]);
      expect(await service.manualBackups()).toEqual([{ stamp, state: "failed", error: "marker refused" }]);
    });

    it("is listed ready with its size, and opens only when its marker stands", async () => {
      const { service, store } = harness();
      seedAssets(store);
      const stamp = stampOn(2, 10);
      await service.runBackup("manual", stamp);
      const archive = store.body(BACKUP, layout.archive("manual", stamp))!;

      expect(await service.manualBackups()).toEqual([{ stamp, state: "ready", size: archive.length }]);
      await expect(readAll(await service.openBackupOnDemand(stamp))).resolves.toEqual(archive);
      await expect(service.openBackupOnDemand(`${stamp.slice(0, -1)}1`)).rejects.toBeInstanceOf(
        ManualBackupNotFoundError,
      );
      await expect(service.openBackupOnDemand("notes")).rejects.toBeInstanceOf(ManualBackupNotFoundError);
    });

    it("is listed failed with its reason when it failed before its archive reached the store", async () => {
      // A dump that did not run writes no archive: the record alone remains.
      const { service, store, setDump } = harness();
      // Fails as it is read, the way a pg_dump that dies does.
      setDump(
        () =>
          new Readable({
            read() {
              this.destroy(new Error("pg_dump exited with status 1"));
            },
          }),
      );
      const stamp = stampOn(2, 10);

      const outcome = await service.runBackup("manual", stamp);
      expect(outcome).toMatchObject({ status: "failed", error: expect.any(String) });
      expect(store.keys(BACKUP, layout.manual)).toEqual([layout.failure("manual", stamp)]);
      expect(await service.manualBackups()).toEqual([
        { stamp, state: "failed", error: outcome.error },
      ]);
      // The fake store's guard on delete is about runs; this is a deletion.
      vi.spyOn(store, "delete").mockImplementation(async (bucket: string, key: string) => {
        store.buckets.get(bucket)?.delete(key);
      });
      await service.deleteBackupOnDemand(stamp);
      expect(await service.manualBackups()).toEqual([]);
    });

    it("makes sure the asset bucket exists too: an instance without an image yet", async () => {
      const { service, store } = harness();

      expect((await service.runBackup("manual")).status).toBe("ok");

      expect(store.calls).toContain(`ensure:${ASSETS}`);
    });

    it("is listed failed as interrupted when neither a marker nor a run accounts for it", async () => {
      // A restart cut it: the archive is there, nothing else is.
      const { service, store } = harness();
      const stamp = stampOn(2, 10);
      store.seed(BACKUP, layout.archive("manual", stamp), "TAR-half");

      expect(await service.manualBackups()).toEqual([{ stamp, state: "failed", error: INTERRUPTED }]);
      await expect(service.openBackupOnDemand(stamp)).rejects.toBeInstanceOf(ManualBackupNotFoundError);
    });

    it("reads a failure record it cannot make sense of as a failure still", async () => {
      const { service, store } = harness();
      const stamp = stampOn(2, 10);
      store.seed(BACKUP, layout.archive("manual", stamp), "TAR-half");
      store.seed(BACKUP, layout.failure("manual", stamp), "not json");

      expect(await service.manualBackups()).toEqual([
        { stamp, state: "failed", error: "Failed: its record could not be read" },
      ]);
    });

    it("lists the newest first", async () => {
      const { service, store } = harness();
      for (const day of [1, 3, 2]) {
        store.seed(BACKUP, layout.archive("manual", stampOn(day, 9)), "T", new Date(day));
        store.seed(BACKUP, layout.marker("manual", stampOn(day, 9)), "", new Date(day));
      }

      const stamps = (await service.manualBackups()).map((backup) => backup.stamp);
      expect(stamps).toEqual([stampOn(3, 9), stampOn(2, 9), stampOn(1, 9)]);
    });

    it("deletes with its marker, and a failed one with its record", async () => {
      const { service, store } = harness();
      const ready = stampOn(1, 9);
      store.seed(BACKUP, layout.archive("manual", ready), "T", new Date(1));
      store.seed(BACKUP, layout.marker("manual", ready), "", new Date(1));
      const failed = stampOn(2, 9);
      store.seed(BACKUP, layout.archive("manual", failed), "T", new Date(2));
      store.seed(BACKUP, layout.failure("manual", failed), "{}", new Date(2));
      // The fake store's guard on delete is about runs; this is the
      // administrator's deletion, and no marker of a run needs to stand.
      const deleted: string[] = [];
      vi.spyOn(store, "delete").mockImplementation(async (bucket: string, key: string) => {
        deleted.push(`${bucket}/${key}`);
        store.buckets.get(bucket)?.delete(key);
      });

      await service.deleteBackupOnDemand(ready);
      await service.deleteBackupOnDemand(failed);
      // A run that failed before its archive landed leaves its record alone.
      const recordOnly = stampOn(3, 9);
      store.seed(BACKUP, layout.failure("manual", recordOnly), "{}", new Date(3));
      await service.deleteBackupOnDemand(recordOnly);

      expect(deleted.sort()).toEqual(
        [ready, failed, recordOnly]
          .flatMap((stamp) => [
            layout.archive("manual", stamp),
            layout.marker("manual", stamp),
            layout.failure("manual", stamp),
          ])
          .map((key) => `${BACKUP}/${key}`)
          .sort(),
      );
      expect(store.keys(BACKUP, layout.manual)).toEqual([]);
      await expect(service.deleteBackupOnDemand(ready)).rejects.toBeInstanceOf(ManualBackupNotFoundError);
      await expect(service.deleteBackupOnDemand("notes")).rejects.toBeInstanceOf(ManualBackupNotFoundError);
    });
  });

  it("selects the newest marked scheduled backup, and never one on demand", async () => {
    const { service, store } = harness();
    seedMarkedBackups(store, 3);
    store.seed(BACKUP, layout.archive("scheduled", stampOn(30)), "TAR-unmarked");
    store.seed(BACKUP, layout.archive("manual", stampOn(1)), "TAR");
    store.seed(BACKUP, layout.marker("manual", stampOn(1)), "");
    const newest = backupStamp(new Date(Date.UTC(2026, 11, 3, 3)));

    expect(await service.selectLatestBackup()).toEqual({
      stamp: newest,
      key: layout.archive("scheduled", newest),
    });
  });

  it("reads the state: the scheduled half from the database, the rest from the store", async () => {
    const { service, settings } = harness();
    settings.recorded.push({ at: "2027-01-02T03:00:00.000Z", status: "ok", kind: "scheduled" });
    service.startBackupOnDemand();
    await vi.waitFor(async () => {
      expect((await service.state()).manual[0]?.state).toBe("ready");
    });
    expect(await service.state()).toMatchObject({
      configured: true,
      lastRun: { status: "ok" },
      keep: 14,
      schedule: "0 3 * * *",
      manual: [{ state: "ready" }],
    });
  });
});
