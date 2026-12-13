import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import postgres from "postgres";
import { envSchema } from "@dm/schemas";
import { resetTables, testDb } from "../testing/test-db.js";
import { FoldersService } from "./folders.service.js";
import {
  FolderNameInvalidError,
  FolderNameTakenError,
  FolderNotFoundError,
} from "./folder-errors.js";
import { assets, folders } from "../database/schema.js";

const ASSET_A = "9a4f0c1e-2b3d-4e5f-8a6b-7c8d9e0f1a2b";
const ASSET_B = "0b1e2f3a-4c5d-4e5f-8a9b-0c1d2e3f4a5b";

/**
 * Folder CRUD (asset-folders capability): trimmed, case-insensitively
 * unique names; a deletion returns its assets to uncategorized — never
 * deletes one — and answers with how many moved.
 */
describe("FoldersService", () => {
  const service = new FoldersService(testDb);

  /** The other parties of the deletion race: one connection each. */
  const holder = postgres(envSchema.parse(process.env).DATABASE_URL, { max: 1 });
  const assigner = postgres(envSchema.parse(process.env).DATABASE_URL, { max: 1 });
  let holding = false;

  async function stopHolding(): Promise<void> {
    if (!holding) return;
    await holder`rollback`;
    holding = false;
  }

  /** The outcome of a promise, never left to reject unobserved. */
  function settle<T>(promise: Promise<T>) {
    return promise.then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error }),
    );
  }

  /** Waits until at least `count` statements wait for a lock. */
  async function waitForWaiting(count: number): Promise<void> {
    await vi.waitFor(
      async () => {
        const rows = await testDb.execute<{ waiting: number }>(
          sql`select count(*)::int as waiting from pg_locks where not granted`,
        );
        expect(rows[0]!.waiting).toBeGreaterThanOrEqual(count);
      },
      { timeout: 5000, interval: 50 },
    );
  }

  beforeAll(resetTables);
  beforeEach(async () => {
    // A failed test may leave its lock held: releasing it first keeps
    // the truncate of the next test from waiting on it.
    await stopHolding();
    await resetTables();
  });
  afterAll(async () => {
    await stopHolding();
    await Promise.all([holder.end(), assigner.end()]);
  });

  async function seedAsset(id: string, folderId: string | null): Promise<void> {
    await testDb.insert(assets).values({
      id,
      s3Key: `assets/${id}/original`,
      thumbnailKey: `assets/${id}/thumbnail.webp`,
      fileName: `${id}.png`,
      contentType: "image/png",
      size: 1000,
      width: 100,
      height: 100,
      folderId,
    });
  }

  it("creates, renames and lists folders with asset counts", async () => {
    const maps = await service.create("Maps");
    expect(maps).toMatchObject({ name: "Maps", assetCount: 0 });
    const flags = await service.create("Flags");
    await seedAsset(ASSET_A, maps.id);
    const listed = await service.list();
    expect(listed.folders.map((folder) => folder.name)).toEqual(["Flags", "Maps"]);
    expect(listed.folders.find((folder) => folder.id === maps.id)?.assetCount).toBe(1);
    // The aggregates the manager shows beside "all" and "uncategorized".
    expect(listed.totalCount).toBe(1);
    expect(listed.uncategorizedCount).toBe(0);
    const renamed = await service.rename(flags.id, "  Dungeon flags  ");
    expect(renamed.name).toBe("Dungeon flags");
    expect(renamed.assetCount).toBe(0);
    void maps;
  });

  it("refuses duplicate names case-insensitively and empty ones", async () => {
    await service.create("Maps");
    await expect(service.create("maps")).rejects.toBeInstanceOf(FolderNameTakenError);
    await expect(service.create("  ")).rejects.toBeInstanceOf(FolderNameInvalidError);
    await expect(service.create("x".repeat(81))).rejects.toBeInstanceOf(FolderNameInvalidError);
  });

  it("deletes a folder, counts what it uncategorizes and never deletes an asset", async () => {
    const maps = await service.create("Maps");
    await seedAsset(ASSET_A, maps.id);
    await seedAsset(ASSET_B, maps.id);
    const answer = await service.delete(maps.id);
    expect(answer.moved).toBe(2);
    await expect(service.list()).resolves.toEqual({
      folders: [],
      uncategorizedCount: 2,
      totalCount: 2,
    });
    const rows = await testDb
      .select({ id: assets.id, folderId: assets.folderId })
      .from(assets)
      .orderBy(assets.id);
    expect(rows).toEqual([
      { id: ASSET_B, folderId: null },
      { id: ASSET_A, folderId: null },
    ]);
  });

  it("holds its folder against new assignments until the deletion commits", async () => {
    // PR #15 review: the count was read before the folder was deleted,
    // so an asset moved in between was uncategorized but not counted.
    const maps = await service.create("Maps");
    await seedAsset(ASSET_A, maps.id);
    await seedAsset(ASSET_B, null);
    // Another transaction holds the asset row the deletion must write:
    // the deletion stops between its lock on the folder and that write.
    await holder`begin`;
    holding = true;
    await holder`update assets set file_name = file_name where id = ${ASSET_A}`;
    const deletion = settle(service.delete(maps.id));
    await waitForWaiting(1);
    // An assignment reaching its write meanwhile waits on the folder.
    const assignment = settle(
      assigner`update assets set folder_id = ${maps.id} where id = ${ASSET_B}`,
    );
    await waitForWaiting(2);
    await holder`commit`;
    holding = false;
    const outcome = await deletion;
    if (!outcome.ok) throw outcome.error;
    expect(outcome.value).toEqual({ moved: 1 });
    // The assignment resumed on a folder that no longer exists.
    const raced = await assignment;
    expect(raced.ok).toBe(false);
    if (!raced.ok) {
      expect((raced.error as { code?: string }).code).toBe("23503");
    }
    const rows = await testDb
      .select({ id: assets.id, folderId: assets.folderId })
      .from(assets)
      .orderBy(assets.id);
    expect(rows).toEqual([
      { id: ASSET_B, folderId: null },
      { id: ASSET_A, folderId: null },
    ]);
  });

  it("refuses renames and deletions of unknown folders", async () => {
    await expect(service.rename(ASSET_A, "X")).rejects.toBeInstanceOf(FolderNotFoundError);
    await expect(service.delete(ASSET_A)).rejects.toBeInstanceOf(FolderNotFoundError);
    await expect(service.assertExists(ASSET_A)).rejects.toBeInstanceOf(FolderNotFoundError);
  });

  it("answers folder_not_found when the folder vanishes between its check and the rename", async () => {
    const maps = await service.create("Maps");
    const check = vi
      .spyOn(service, "assertExists")
      .mockImplementation(async (id: string) => {
        const [row] = await testDb
          .select({ id: folders.id })
          .from(folders)
          .where(eq(folders.id, id))
          .limit(1);
        if (!row) throw new FolderNotFoundError();
        // Deleted right after the check: the write finds no row.
        await testDb.delete(folders).where(eq(folders.id, id));
      });
    try {
      await expect(service.rename(maps.id, "Dungeon maps")).rejects.toBeInstanceOf(
        FolderNotFoundError,
      );
    } finally {
      check.mockRestore();
    }
  });

  it("accepts a rename onto itself (no-op is not a conflict)", async () => {
    const maps = await service.create("Maps");
    await expect(service.rename(maps.id, "maps")).resolves.toMatchObject({ name: "maps" });
  });
});
