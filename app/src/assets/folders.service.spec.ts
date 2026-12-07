import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resetTables, testDb } from "../testing/test-db.js";
import { FoldersService } from "./folders.service.js";
import {
  FolderNameInvalidError,
  FolderNameTakenError,
  FolderNotFoundError,
} from "./folder-errors.js";
import { assets } from "../database/schema.js";

/**
 * Folder CRUD (asset-folders capability): trimmed, case-insensitively
 * unique names; a deletion returns its assets to uncategorized — never
 * deletes one — and answers with how many moved.
 */
describe("FoldersService", () => {
  const service = new FoldersService(testDb);

  beforeAll(resetTables);
  beforeEach(resetTables);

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
    await seedAsset("9a4f0c1e-2b3d-4e5f-8a6b-7c8d9e0f1a2b", maps.id);
    const listed = await service.list();
    expect(listed.map((folder) => folder.name)).toEqual(["Flags", "Maps"]);
    expect(listed.find((folder) => folder.id === maps.id)?.assetCount).toBe(1);
    const renamed = await service.rename(flags.id, "  Dungeon flags  ");
    expect(renamed.name).toBe("Dungeon flags");
    void flags;
  });

  it("refuses duplicate names case-insensitively and empty ones", async () => {
    await service.create("Maps");
    await expect(service.create("maps")).rejects.toBeInstanceOf(FolderNameTakenError);
    await expect(service.create("  ")).rejects.toBeInstanceOf(FolderNameInvalidError);
    await expect(service.create("x".repeat(81))).rejects.toBeInstanceOf(FolderNameInvalidError);
  });

  it("deletes a folder and returns its assets to uncategorized", async () => {
    const maps = await service.create("Maps");
    await seedAsset("9a4f0c1e-2b3d-4e5f-8a6b-7c8d9e0f1a2b", maps.id);
    await seedAsset("0b1e2f3a-4c5d-4e5f-8a9b-0c1d2e3f4a5b", maps.id);
    const answer = await service.delete(maps.id);
    expect(answer.moved).toBe(2);
    await expect(service.list()).resolves.toEqual([]);
    const rows = await testDb
      .select({ folderId: assets.folderId })
      .from(assets);
    expect(rows).toEqual([{ folderId: null }, { folderId: null }]);
    void maps;
  });

  it("refuses renames and deletions of unknown folders", async () => {
    const id = "9a4f0c1e-2b3d-4e5f-8a6b-7c8d9e0f1a2b";
    await expect(service.rename(id, "X")).rejects.toBeInstanceOf(FolderNotFoundError);
    await expect(service.delete(id)).rejects.toBeInstanceOf(FolderNotFoundError);
    await expect(service.assertExists(id)).rejects.toBeInstanceOf(FolderNotFoundError);
  });

  it("accepts a rename onto itself (no-op is not a conflict)", async () => {
    const maps = await service.create("Maps");
    await expect(service.rename(maps.id, "maps")).resolves.toMatchObject({ name: "maps" });
  });
});
