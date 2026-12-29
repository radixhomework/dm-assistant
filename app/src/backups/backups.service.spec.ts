import { Logger } from "@nestjs/common";
import { Readable } from "node:stream";
import { afterAll, describe, expect, it, vi } from "vitest";
import type { BackupOutcome } from "@dm/schemas";
import type { PutBody, StoredObjectInfo, StorageService } from "../assets/storage.service.js";
import type { SettingsService } from "../settings/settings.service.js";
import {
  BackupRunningError,
  BackupsNotConfiguredError,
  BackupsService,
  type BackupsEnv,
} from "./backups.service.js";
import { BackupLayout, backupStamp } from "./layout.js";
/**
 * The run on an in-memory store (tasks 2.1, 2.3 and 2.5): the order of
 * the steps — each one asserts the effect of the one before it — the
 * outcome recorded for each shape of run, and the runs that are refused.
 */
const ASSETS = "dm-assistant";
const BACKUP = "dm-assistant-backups";
const layout = new BackupLayout("dm-assistant");

type Stored = { body: Buffer; at: Date };

/** A step of the run the spec makes fail. */
type Step = "dump" | "copy" | "marker" | "purge" | "retention";

class FakeStore {
  /** Every call, in order: `<operation>:<bucket>/<key>`. */
  readonly calls: string[] = [];
  readonly buckets = new Map<string, Map<string, Stored>>();
  /** Set by a spec: the next call of that step throws `message`. */
  failing: { step: Step; message: string } | null = null;

  private objects(bucket: string): Map<string, Stored> {
    let objects = this.buckets.get(bucket);
    if (objects === undefined) {
      objects = new Map();
      this.buckets.set(bucket, objects);
    }
    return objects;
  }

  /** An object seeded by a spec: dated at the epoch, before any run. */
  seed(bucket: string, key: string, body = "x"): void {
    this.objects(bucket).set(key, { body: Buffer.from(body), at: new Date(0) });
  }

  keys(bucket: string, prefix = ""): string[] {
    return [...this.buckets.get(bucket)?.keys() ?? []].filter((key) => key.startsWith(prefix));
  }

  body(bucket: string, key: string): Buffer | undefined {
    return this.buckets.get(bucket)?.get(key)?.body;
  }

  /** The markers a run wrote — dated after the epoch, unlike a seed. */
  private runMarkers(): string[] {
    return this.written(BACKUP).filter((key) => key.endsWith(".ok"));
  }

  /** The keys a run wrote, in the order it wrote them. */
  written(bucket: string): string[] {
    return [...this.buckets.get(bucket) ?? []]
      .filter(([, { at }]) => at.getTime() > 0)
      .map(([key]) => key);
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
    this.fail("dump");
    // The bucket was ensured before the first byte of the dump.
    expect(this.buckets.has(bucket)).toBe(true);
    const bytes = await readAll(body);
    this.objects(bucket).set(key, { body: bytes, at: new Date() });
    return { bytes: bytes.length };
  }

  async put(bucket: string, key: string, body: PutBody): Promise<void> {
    this.calls.push(`put:${bucket}/${key}`);
    const bytes = await readAll(body.stream);
    if (key.endsWith(".ok")) {
      this.fail("marker");
      // The marker comes once the mirror holds every object of the asset
      // bucket — never before.
      for (const source of this.keys(ASSETS)) {
        expect(this.objects(bucket).has(layout.mirror(source))).toBe(true);
      }
    }
    this.objects(bucket).set(key, { body: bytes, at: new Date() });
  }

  async copy(
    source: { bucket: string; key: string },
    target: { bucket: string; key: string },
  ): Promise<void> {
    this.calls.push(`copy:${source.bucket}/${source.key}->${target.bucket}/${target.key}`);
    this.fail("copy");
    // The mirror starts after the dump is stored.
    expect(this.keys(BACKUP, layout.db).some((key) => key.endsWith(".dump"))).toBe(true);
    const origin = this.objects(source.bucket).get(source.key);
    if (origin === undefined) throw new Error(`NoSuchKey: ${source.key}`);
    this.objects(target.bucket).set(target.key, { body: origin.body, at: new Date() });
  }

  async delete(bucket: string, key: string): Promise<void> {
    this.calls.push(`delete:${bucket}/${key}`);
    // Nothing is destroyed before the marker of a run stands.
    expect(this.runMarkers().length).toBeGreaterThan(0);
    this.buckets.get(bucket)?.delete(key);
  }

  async listKeys(bucket: string): Promise<string[]> {
    return (await this.listObjects(bucket)).map((object) => object.key);
  }

  async listObjects(bucket: string, prefix = ""): Promise<StoredObjectInfo[]> {
    this.calls.push(`list:${bucket}?prefix=${prefix}`);
    if (bucket === ASSETS && prefix === "trash/") this.fail("purge");
    if (bucket === BACKUP && prefix === layout.db) this.fail("retention");
    return [...this.buckets.get(bucket) ?? []]
      .filter(([key]) => key.startsWith(prefix))
      .map(([key, { at }]) => ({ key, lastModified: at }));
  }
}

class FakeSettings {
  readonly recorded: BackupOutcome[] = [];

  constructor(private readonly store: FakeStore) {}

  async recordLastBackup(outcome: BackupOutcome): Promise<void> {
    this.store.calls.push("record");
    // A run recorded as a backup has its marker: the marker precedes
    // the record, as it precedes everything that destroys.
    if (outcome.status === "ok") {
      expect(this.store.keys(BACKUP, layout.db).some((key) => key.endsWith(".ok"))).toBe(true);
    }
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
  };
  const service = new BackupsService(
    env,
    store as unknown as StorageService,
    settings as unknown as SettingsService,
    (url) => dump(url),
  );
  return { store, settings, service, dumped, setDump: (next: typeof dump) => void (dump = next) };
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

/** `count` marked backups of earlier days, left by earlier runs. */
function seedMarkedBackups(store: FakeStore, count: number): string[] {
  const keys: string[] = [];
  for (let day = 1; day <= count; day += 1) {
    const stamp = backupStamp(new Date(Date.UTC(2026, 11, day, 3)));
    store.seed(BACKUP, layout.dump(stamp), "PGDMP-earlier");
    store.seed(BACKUP, layout.marker(stamp), "");
    keys.push(layout.dump(stamp));
  }
  return keys;
}

/** Two live assets, and one trashed before any run. */
function seedAssets(store: FakeStore): void {
  store.seed(ASSETS, "assets/a/original");
  store.seed(ASSETS, "assets/a/thumbnail.webp");
  store.seed(ASSETS, "trash/assets/old/original");
}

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

    it("refuses a run asked for directly, naming the variable", async () => {
      const { service } = harness({ backupBucket: "" });
      await expect(service.runBackup()).rejects.toBeInstanceOf(BackupsNotConfiguredError);
    });
  });

  it("says its schedule at startup when configured", () => {
    const { service } = harness();
    service.onModuleInit();
    expect(service.configured).toBe(true);
    expect(log).toHaveBeenCalled();
    const announced = log.mock.calls.flat().find((arg) => typeof arg === "string" && arg.startsWith("Backups:"));
    expect(announced).toBe(
      `Backups: database and assets to "${BACKUP}/dm-assistant" at "0 3 * * *", keeping 14`,
    );
  });

  it("refuses a concurrent run, and accepts one once the first is over", async () => {
    const { service, setDump } = harness();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    setDump(
      () =>
        Readable.from(
          (async function* () {
            yield Buffer.from("PGDMP");
            await gate;
            yield Buffer.from("-the-dump");
          })(),
        ),
    );
    const first = service.runBackup();
    await new Promise((resolve) => setTimeout(resolve, 20));

    await expect(service.runBackup()).rejects.toBeInstanceOf(BackupRunningError);

    release();
    expect((await first).status).toBe("ok");
    // The refusal is not for good: the flag left with the first run.
    setDump(() => Readable.from([Buffer.from("PGDMP-again")]));
    expect((await service.runBackup()).status).toBe("ok");
  });

  it("runs its steps in order: dump, mirror, marker, then the cleanup, then the record", async () => {
    const { service, store, settings, dumped } = harness();
    seedAssets(store);
    seedMarkedBackups(store, 2);

    const outcome = await service.runBackup();

    expect(outcome).toEqual({
      at: expect.any(String),
      status: "ok",
      dbBytes: Buffer.byteLength("PGDMP-the-dump"),
      assetsCopied: 3,
      trashedDestroyed: 1,
      backupsPruned: 0,
    });
    expect(dumped).toEqual(["postgres://dm:dm@db:5432/dm_assistant"]);
    // Each step follows the one it depends on.
    inOrder(
      store.calls,
      /^ensure:/,
      /^putStream:.*\.dump$/,
      /^list:/,
      /^copy:/,
      /^put:.*\.ok$/,
      /^list:dm-assistant\?prefix=trash\/$/,
      /^delete:dm-assistant\/trash\//,
      /^list:dm-assistant-backups\?prefix=dm-assistant\/db\/$/,
      /^record$/,
    );
    // The trashed object went to the mirror under its original key, and
    // nowhere under a trash name.
    const mirrored = store.keys(BACKUP, layout.assets);
    expect(mirrored).toEqual([
      `${layout.assets}assets/a/original`,
      `${layout.assets}assets/a/thumbnail.webp`,
      `${layout.assets}assets/old/original`,
    ]);
    // The marker stands beside the dump, empty.
    const written = store.written(BACKUP).filter((key) => key.startsWith(layout.db));
    expect(written).toHaveLength(2);
    const [dump] = written.filter((key) => key.endsWith(".dump"));
    const [marker] = written.filter((key) => key.endsWith(".ok"));
    expect(dump).toBe(`${layout.db}${backupStamp(new Date(outcome.at))}.dump`);
    expect(marker).toBe(dump!.replace(/\.dump$/, ".ok"));
    expect(store.body(BACKUP, dump!)).toEqual(Buffer.from("PGDMP-the-dump"));
    expect(store.body(BACKUP, marker!)).toEqual(Buffer.alloc(0));
    expect(settings.recorded).toEqual([outcome]);
  });

  it("leaves the dump without its marker, and cleans up nothing, when the mirror fails", async () => {
    const { service, store, settings } = harness();
    seedAssets(store);
    seedMarkedBackups(store, 2);
    store.failing = { step: "copy", message: "store unreachable" };

    const outcome = await service.runBackup();

    expect(outcome).toMatchObject({ status: "failed", error: "store unreachable" });
    const written = store.written(BACKUP);
    // The dump is there, and nothing else: no marker, no cleanup.
    expect(written).toHaveLength(1);
    expect(written[0]).toMatch(/\.dump$/);
    expect(store.body(BACKUP, written[0]!.replace(/\.dump$/, ".ok"))).toBeUndefined();
    expect(store.calls.filter((call) => call.startsWith("delete:") || call.includes("prefix=trash/"))).toEqual([]);
    expect(settings.recorded).toEqual([outcome]);
  });

  it("prunes nothing when the dump itself fails, whatever is stored", async () => {
    const { service, store, settings } = harness();
    const earlier = seedMarkedBackups(store, 15);
    store.failing = { step: "dump", message: "pg_dump did not produce a dump: connection refused" };

    const outcome = await service.runBackup();

    expect(outcome).toMatchObject({
      status: "failed",
      error: "pg_dump did not produce a dump: connection refused",
    });
    // The fifteen marked backups are all still there, markers included.
    expect(store.keys(BACKUP, layout.db)).toHaveLength(30);
    for (const key of earlier) expect(store.body(BACKUP, key)).toBeDefined();
    expect(store.calls.filter((call) => call.startsWith("delete:"))).toEqual([]);
    expect(settings.recorded).toEqual([outcome]);
  });

  it("records a cleanup failure beside a successful backup, and goes on with the other step", async () => {
    const { service, store, settings } = harness();
    seedAssets(store);
    seedMarkedBackups(store, 16);
    store.failing = { step: "purge", message: "trash listing refused" };

    const outcome = await service.runBackup();

    expect(outcome).toMatchObject({
      status: "ok",
      cleanupError: "trash purge: trash listing refused",
      backupsPruned: 3,
    });
    // The trash purge was not retried within the run; the retention ran:
    // sixteen marked backups and the new one, keeping fourteen, less the
    // three oldest.
    expect(store.body(ASSETS, "trash/assets/old/original")).toBeDefined();
    expect(store.keys(BACKUP, layout.db)).toHaveLength(28);
    expect(settings.recorded).toEqual([outcome]);
  });

  it("records a retention failure the same way", async () => {
    const { service, store } = harness();
    store.failing = { step: "retention", message: "list refused" };

    const outcome = await service.runBackup();

    expect(outcome).toMatchObject({ status: "ok", cleanupError: "retention: list refused" });
  });

  it("selects the newest marked dump, never an unmarked newer one", async () => {
    const { service, store } = harness();
    const marked = seedMarkedBackups(store, 2);
    store.seed(BACKUP, layout.dump(backupStamp(new Date(Date.UTC(2026, 11, 30, 3)))), "PGDMP-orphan");

    const latest = await service.selectLatestBackup();

    expect(latest?.key).toBe(marked.at(-1));
  });

  it("returns nothing to restore from a store that holds no backup", async () => {
    const { service, store } = harness();
    store.seed(BACKUP, layout.dump(backupStamp(new Date())), "PGDMP-orphan");

    expect(await service.selectLatestBackup()).toBeNull();
  });
});
