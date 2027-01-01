import { beforeEach, describe, expect, it, vi } from "vitest";
import { Logger, ServiceUnavailableException } from "@nestjs/common";
import { eq } from "drizzle-orm";
import { envSchema, type Env } from "@dm/schemas";
import { assets } from "../database/schema.js";
import { resetTables, testDb } from "../testing/test-db.js";
import type { SettingsService } from "../settings/settings.service.js";
import { AssetsService } from "./assets.service.js";
import { FoldersService } from "./folders.service.js";
import type { StorageService } from "./storage.service.js";

/**
 * A deleted asset's objects (backups-and-restore, task 3.1): to the
 * trash area while a backup bucket is configured, destroyed at once
 * without one. The rows are real; the store is a map.
 */
const ASSET = "9a4f0c1e-2b3d-4e5f-8a6b-7c8d9e0f1a2b";
const ORIGINAL = `assets/${ASSET}/original`;
const THUMBNAIL = `assets/${ASSET}/thumbnail.webp`;
const BACKUP_BUCKET = "dm-assistant-backups";

/** A store of dated keys, failing where a spec asks it to. */
class FakeStore {
  readonly objects = new Map<string, Date>();
  readonly calls: string[] = [];
  failCopies = false;
  /** The copy rank (from 0) at which the store starts failing. */
  failCopiesFrom = Infinity;
  /** The rank (from 0) of the existence check that fails. */
  failExistsAt = Infinity;
  /** A copy target that fails once: the next attempt at it succeeds. */
  failCopyOnce: string | null = null;
  private copiesMade = 0;
  private checksMade = 0;
  failDeletes = false;
  /** The copy the store holds, until the test releases it. */
  private hold: { target: string; reached: () => void; resume: Promise<void> } | null = null;

  /** Holds the next copy to `target`: `reached` settles once it waits. */
  holdCopyOf(target: string): { reached: Promise<void>; release: () => void } {
    let reached!: () => void;
    let release!: () => void;
    const reachedPromise = new Promise<void>((resolve) => {
      reached = resolve;
    });
    const resume = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.hold = { target, reached, resume };
    return { reached: reachedPromise, release };
  }

  readonly exists = vi.fn(async (_bucket: string, key: string) => {
    const rank = this.checksMade;
    this.checksMade += 1;
    if (rank === this.failExistsAt) throw new Error("store down");
    return this.objects.has(key);
  });
  readonly copy = vi.fn(
    async (source: { key: string }, target: { key: string }): Promise<void> => {
      this.calls.push(`copy:${source.key}->${target.key}`);
      const rank = this.copiesMade;
      this.copiesMade += 1;
      const once = this.failCopyOnce === target.key;
      if (once) this.failCopyOnce = null;
      if (this.hold !== null && this.hold.target === target.key) {
        const hold = this.hold;
        this.hold = null;
        hold.reached();
        await hold.resume;
      }
      if (this.failCopies || rank >= this.failCopiesFrom || once) {
        throw new Error("store down");
      }
      this.objects.set(target.key, new Date());
    },
  );
  readonly delete = vi.fn(async (_bucket: string, key: string): Promise<void> => {
    this.calls.push(`delete:${key}`);
    if (this.failDeletes) throw new Error("delete refused");
    this.objects.delete(key);
  });

  asStorage(): StorageService {
    return this as unknown as StorageService;
  }
}

function serviceFor(store: FakeStore, backupBucket: string): AssetsService {
  const env: Env = envSchema.parse({
    S3_BUCKET: "dm-assistant",
    BACKUP_S3_BUCKET: backupBucket,
  });
  return new AssetsService(
    testDb,
    env,
    store.asStorage(),
    { getMaxUploadMb: async () => 50 } as SettingsService,
    new FoldersService(testDb),
  );
}

async function seedAsset(): Promise<void> {
  await testDb.insert(assets).values({
    id: ASSET,
    s3Key: ORIGINAL,
    thumbnailKey: THUMBNAIL,
    fileName: "map.png",
    contentType: "image/png",
    size: 1000,
    width: 100,
    height: 100,
  });
}

async function rowExists(): Promise<boolean> {
  return (await testDb.select().from(assets).where(eq(assets.id, ASSET))).length > 0;
}

describe("a deleted asset's objects", () => {
  beforeEach(async () => {
    await resetTables();
    vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
  });

  it("move to the trash area while a backup bucket is configured", async () => {
    const store = new FakeStore();
    store.objects.set(ORIGINAL, new Date(0));
    store.objects.set(THUMBNAIL, new Date(0));
    await seedAsset();

    await serviceFor(store, BACKUP_BUCKET).delete(ASSET);

    expect(await rowExists()).toBe(false);
    expect([...store.objects.keys()].sort()).toEqual(
      [`trash/${ORIGINAL}`, `trash/${THUMBNAIL}`].sort(),
    );
    // Both copies stand before the row goes; the originals follow it.
    expect(store.calls).toEqual([
      `copy:${ORIGINAL}->trash/${ORIGINAL}`,
      `copy:${THUMBNAIL}->trash/${THUMBNAIL}`,
      `delete:${ORIGINAL}`,
      `delete:${THUMBNAIL}`,
    ]);
  });

  it("are destroyed at once while no backup bucket is configured", async () => {
    const store = new FakeStore();
    store.objects.set(ORIGINAL, new Date(0));
    store.objects.set(THUMBNAIL, new Date(0));
    await seedAsset();

    await serviceFor(store, "").delete(ASSET);

    expect(await rowExists()).toBe(false);
    expect([...store.objects.keys()]).toEqual([]);
    expect(store.copy).not.toHaveBeenCalled();
  });

  it("leave a trash copy that exists already alone — its date stays the trash time", async () => {
    const store = new FakeStore();
    const trashedAt = new Date(Date.UTC(2026, 11, 1));
    store.objects.set(ORIGINAL, new Date(0));
    store.objects.set(THUMBNAIL, new Date(0));
    store.objects.set(`trash/${THUMBNAIL}`, trashedAt);
    await seedAsset();

    await serviceFor(store, BACKUP_BUCKET).delete(ASSET);

    expect(store.copy).toHaveBeenCalledTimes(1);
    expect(store.copy).toHaveBeenCalledWith(
      { bucket: "dm-assistant", key: ORIGINAL },
      { bucket: "dm-assistant", key: `trash/${ORIGINAL}` },
    );
    expect(store.objects.get(`trash/${THUMBNAIL}`)).toEqual(trashedAt);
    expect(store.objects.has(THUMBNAIL)).toBe(false);
  });

  it("stay, row and all, when the copy to the trash fails: the store's word is not taken", async () => {
    const store = new FakeStore();
    store.objects.set(ORIGINAL, new Date(0));
    store.objects.set(THUMBNAIL, new Date(0));
    store.failCopies = true;
    await seedAsset();

    await expect(serviceFor(store, BACKUP_BUCKET).delete(ASSET)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );

    // The asset is exactly as it was: its row, its bytes, nothing in the
    // trash — so the deletion can be asked for again (PR #27 review).
    expect(await rowExists()).toBe(true);
    expect([...store.objects.keys()].sort()).toEqual([ORIGINAL, THUMBNAIL].sort());
    expect(store.delete).not.toHaveBeenCalled();
  });

  it("stay when the second copy fails: the first one goes, nothing is half in the trash", async () => {
    const store = new FakeStore();
    store.objects.set(ORIGINAL, new Date(0));
    store.objects.set(THUMBNAIL, new Date(0));
    store.failCopiesFrom = 1;
    await seedAsset();

    await expect(serviceFor(store, BACKUP_BUCKET).delete(ASSET)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );

    expect(await rowExists()).toBe(true);
    expect([...store.objects.keys()].sort()).toEqual([ORIGINAL, THUMBNAIL].sort());
    expect(store.delete).toHaveBeenCalledWith("dm-assistant", `trash/${ORIGINAL}`);
    expect(store.delete).toHaveBeenCalledTimes(1);
  });

  it("can be asked for again once the store answers", async () => {
    const store = new FakeStore();
    store.objects.set(ORIGINAL, new Date(0));
    store.objects.set(THUMBNAIL, new Date(0));
    await seedAsset();
    const service = serviceFor(store, BACKUP_BUCKET);
    store.failCopies = true;
    await expect(service.delete(ASSET)).rejects.toBeInstanceOf(ServiceUnavailableException);

    store.failCopies = false;
    await service.delete(ASSET);

    expect(await rowExists()).toBe(false);
    expect([...store.objects.keys()].sort()).toEqual(
      [`trash/${ORIGINAL}`, `trash/${THUMBNAIL}`].sort(),
    );
  });

  it("leave no fresh trash copy when the row resists its deletion", async () => {
    // The copies stand and the row's deletion fails: the copies just made
    // go again, the ones the trash held already stay.
    const store = new FakeStore();
    const trashedAt = new Date(Date.UTC(2026, 11, 1));
    store.objects.set(ORIGINAL, new Date(0));
    store.objects.set(THUMBNAIL, new Date(0));
    store.objects.set(`trash/${THUMBNAIL}`, trashedAt);
    await seedAsset();
    const failing = vi.spyOn(testDb, "delete").mockImplementation(() => {
      throw new Error("connection lost");
    });

    try {
      await expect(serviceFor(store, BACKUP_BUCKET).delete(ASSET)).rejects.toThrow("connection lost");
    } finally {
      failing.mockRestore();
    }

    expect(await rowExists()).toBe(true);
    expect([...store.objects.keys()].sort()).toEqual(
      [ORIGINAL, THUMBNAIL, `trash/${THUMBNAIL}`].sort(),
    );
    expect(store.objects.get(`trash/${THUMBNAIL}`)).toEqual(trashedAt);
    expect(store.delete).toHaveBeenCalledTimes(1);
    expect(store.delete).toHaveBeenCalledWith("dm-assistant", `trash/${ORIGINAL}`);
  });

  it("stay when the store cannot say whether the trash holds a copy", async () => {
    // The first check answers, the second cannot: the copy made on the
    // first answer is rolled back like a failed copy.
    const store = new FakeStore();
    store.objects.set(ORIGINAL, new Date(0));
    store.objects.set(THUMBNAIL, new Date(0));
    store.failExistsAt = 1;
    await seedAsset();

    await expect(serviceFor(store, BACKUP_BUCKET).delete(ASSET)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );

    expect(await rowExists()).toBe(true);
    expect([...store.objects.keys()].sort()).toEqual([ORIGINAL, THUMBNAIL].sort());
    expect(store.delete).toHaveBeenCalledWith("dm-assistant", `trash/${ORIGINAL}`);
    expect(store.delete).toHaveBeenCalledTimes(1);
  });

  it("of one asset are retired by one deletion at a time", async () => {
    // Two deletions overlap. The first fails on its thumbnail copy; left
    // alone with the second, its rollback removed the original's copy —
    // which the second had relied on instead of making its own.
    const store = new FakeStore();
    store.objects.set(ORIGINAL, new Date(0));
    store.objects.set(THUMBNAIL, new Date(0));
    await seedAsset();
    const service = serviceFor(store, BACKUP_BUCKET);
    store.failCopyOnce = `trash/${THUMBNAIL}`;
    // The store holds the first deletion's thumbnail copy: it has copied
    // the original and waits.
    const held = store.holdCopyOf(`trash/${THUMBNAIL}`);

    const first = service.delete(ASSET);
    await held.reached;
    const second = service.delete(ASSET);
    // Time for the second to get as far as it may while the first waits.
    await new Promise((resolve) => setTimeout(resolve, 30));
    held.release();

    await expect(first).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(second).resolves.toBeUndefined();
    expect(await rowExists()).toBe(false);
    expect([...store.objects.keys()].sort()).toEqual(
      [`trash/${ORIGINAL}`, `trash/${THUMBNAIL}`].sort(),
    );
    // The second waited for the first, then made both copies its own.
    expect(store.calls).toEqual([
      `copy:${ORIGINAL}->trash/${ORIGINAL}`,
      `copy:${THUMBNAIL}->trash/${THUMBNAIL}`,
      `delete:trash/${ORIGINAL}`,
      `copy:${ORIGINAL}->trash/${ORIGINAL}`,
      `copy:${THUMBNAIL}->trash/${THUMBNAIL}`,
      `delete:${ORIGINAL}`,
      `delete:${THUMBNAIL}`,
    ]);
  });

  it("an upload is refused when the store cannot say the identifier is free", async () => {
    const store = new FakeStore();
    store.failExistsAt = 0;

    await expect(
      (serviceFor(store, BACKUP_BUCKET) as unknown as { assertIdIsPreservedNowhere: (id: string) => Promise<void> })
        .assertIdIsPreservedNowhere(ASSET),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it("keep their trash copy when the original's removal fails", async () => {
    const store = new FakeStore();
    store.objects.set(ORIGINAL, new Date(0));
    store.objects.set(THUMBNAIL, new Date(0));
    store.failDeletes = true;
    await seedAsset();

    await expect(serviceFor(store, BACKUP_BUCKET).delete(ASSET)).resolves.toBeUndefined();

    // The copies stand beside the originals that resisted: the audit
    // reports those as objects without a row.
    expect([...store.objects.keys()].sort()).toEqual(
      [ORIGINAL, THUMBNAIL, `trash/${ORIGINAL}`, `trash/${THUMBNAIL}`].sort(),
    );
    expect(await rowExists()).toBe(false);
  });
});
