import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { envSchema } from "@dm/schemas";
import { eq } from "drizzle-orm";
import { resetTables, testDb } from "../testing/test-db.js";
import { isForeignKeyViolationOf } from "../database/foreign-key-violation.js";

const FOLDER_FK = "assets_folder_id_folders_id_fk";
import { assetReferences, assets, folders } from "../database/schema.js";
import { AssetsService } from "./assets.service.js";
import { FoldersService } from "./folders.service.js";
import { FolderNotFoundError } from "./folder-errors.js";
import { EntitiesService } from "../entities/entities.service.js";
import { RelationshipsService } from "../relationships/relationships.service.js";
import { CatalogSourcesService } from "../catalog-sources/sources.service.js";
import type { SettingsService } from "../settings/settings.service.js";
import type { StorageService } from "./storage.service.js";

/**
 * The folder behaviour of the asset library (asset-folders
 * capability): the listing carries and filters by folder; the upload
 * destination is validated before any byte moves; a metadata update
 * touches only the folder and the display name — the gateway path and
 * the record references are untouched.
 */
describe("asset folders (service)", () => {
  const assetsService = new AssetsService(
    testDb,
    envSchema.parse({}),
    {} as StorageService,
    { getMaxUploadMb: async () => 50 } as SettingsService,
    new FoldersService(testDb),
  );
  const foldersService = new FoldersService(testDb);
  const entitiesService = new EntitiesService(
    testDb,
    new RelationshipsService(testDb),
    new CatalogSourcesService(testDb),
  );
  /** The service's own reads, for a fault between a read and its write. */
  const reads = assetsService as unknown as {
    rowById: (id: string) => Promise<unknown>;
    folderNameOf: (id: string) => Promise<string | undefined>;
  };

  const ASSET_A = "9a4f0c1e-2b3d-4e5f-8a6b-7c8d9e0f1a2b";
  const ASSET_B = "0b1e2f3a-4c5d-4e5f-8a9b-0c1d2e3f4a5b";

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

  async function storedAsset(id: string) {
    const [row] = await testDb
      .select({ folderId: assets.folderId, fileName: assets.fileName })
      .from(assets)
      .where(eq(assets.id, id));
    return row;
  }

  beforeAll(resetTables);
  beforeEach(resetTables);

  it("carries the folder of each asset in the listing", async () => {
    const maps = await foldersService.create("Maps");
    await seedAsset(ASSET_A, maps.id);
    const page = await assetsService.list(1, 60);
    expect(page.items[0]?.folder).toEqual({ id: maps.id, name: "Maps" });
    // Uncategorized when no folder.
    await seedAsset(ASSET_B, null);
    const all = await assetsService.list(1, 60);
    expect(all.items.map((asset) => asset.folder?.name ?? null)).toEqual([null, "Maps"]);
  });

  it("filters the listing by folder and by uncategorized", async () => {
    const maps = await foldersService.create("Maps");
    await seedAsset(ASSET_A, maps.id);
    await seedAsset(ASSET_B, null);
    const inFolder = await assetsService.list(1, 60, { id: maps.id });
    expect(inFolder.items.map((asset) => asset.id)).toEqual([ASSET_A]);
    expect(inFolder.total).toBe(1);
    const uncategorized = await assetsService.list(1, 60, "none");
    expect(uncategorized.items.map((asset) => asset.id)).toEqual([ASSET_B]);
  });

  it("refuses an upload naming an unknown folder before any transfer", async () => {
    await expect(
      assetsService.upload({
        id: ASSET_A,
        fileName: "map.png",
        body: null as never,
        userId: "8fcf0d98-7a53-40ad-b33d-9a2743a58559",
        folderId: ASSET_B,
      }),
    ).rejects.toBeInstanceOf(FolderNotFoundError);
    // Nothing was stored.
    const rows = await testDb.select().from(assets);
    expect(rows).toEqual([]);
  });

  it("moves an asset without touching its path or its references", async () => {
    const maps = await foldersService.create("Maps");
    await seedAsset(ASSET_A, null);
    await entitiesService.create({
      slug: "kept-place",
      type: "places",
      perimeter: "world" as const,
      title: "Kept Place",
      fields: { illustration: `/api/assets/${ASSET_A}` },
    });
    // The reference exists before the move.
    const before = await testDb
      .select()
      .from(assetReferences)
      .where(eq(assetReferences.assetId, ASSET_A));
    expect(before).toHaveLength(1);
    // Move to the folder: same path, same reference.
    const moved = await assetsService.updateMetadata(ASSET_A, { folderId: maps.id });
    expect(moved.folder).toEqual({ id: maps.id, name: "Maps" });
    expect(moved.path).toBe(`/api/assets/${ASSET_A}`);
    expect(await testDb.select().from(assetReferences).where(eq(assetReferences.assetId, ASSET_A)))
      .toEqual(before);
    // Stored fields untouched — the sheet keeps rendering the image.
    const stored = await entitiesService.getBySlug("kept-place");
    expect(stored.fields.illustration).toBe(`/api/assets/${ASSET_A}`);
  });

  it("moves an asset back to uncategorized", async () => {
    const maps = await foldersService.create("Maps");
    await seedAsset(ASSET_A, maps.id);
    const moved = await assetsService.updateMetadata(ASSET_A, { folderId: null });
    expect(moved.folder).toBeNull();
    expect(await storedAsset(ASSET_A)).toEqual({ folderId: null, fileName: `${ASSET_A}.png` });
  });

  it("writes a folder change and a rename together, or not at all", async () => {
    const maps = await foldersService.create("Maps");
    await seedAsset(ASSET_A, null);
    const updated = await assetsService.updateMetadata(ASSET_A, {
      folderId: maps.id,
      fileName: "north keep",
    });
    expect(updated).toMatchObject({
      fileName: "north keep.png",
      displayName: "north keep",
      folder: { id: maps.id, name: "Maps" },
    });
    // A refused rename takes the folder change of the same request down
    // with it: the asset is exactly as it was (PR #15 review).
    await expect(
      assetsService.updateMetadata(ASSET_A, { folderId: null, fileName: ".png" }),
    ).rejects.toMatchObject({ response: { code: "asset_id_invalid" } });
    expect(await storedAsset(ASSET_A)).toEqual({
      folderId: maps.id,
      fileName: "north keep.png",
    });
  });

  it("renames an image keeping path, references and stored extension", async () => {
    await seedAsset(ASSET_A, null);
    await entitiesService.create({
      slug: "renamed-place",
      type: "places",
      perimeter: "world" as const,
      title: "Renamed Place",
      fields: { illustration: `/api/assets/${ASSET_A}` },
    });
    const renamed = await assetsService.updateMetadata(ASSET_A, { fileName: "north keep" });
    expect(renamed.fileName).toBe("north keep.png");
    expect(renamed.displayName).toBe("north keep");
    expect(renamed.path).toBe(`/api/assets/${ASSET_A}`);
    // The reference survives untouched.
    const refs = await testDb
      .select({ assetId: assetReferences.assetId })
      .from(assetReferences);
    expect(refs).toEqual([{ assetId: ASSET_A }]);
    // A name already carrying the extension is stored as-is.
    const again = await assetsService.updateMetadata(ASSET_A, { fileName: "north keep.png" });
    expect(again.fileName).toBe("north keep.png");
  });

  it("refuses a display name that is empty once the extension is removed", async () => {
    await seedAsset(ASSET_A, null);
    // ".png" and a blank name would leave nothing to show in the library.
    for (const fileName of [".png", "  .png  ", "   "]) {
      await expect(assetsService.updateMetadata(ASSET_A, { fileName })).rejects.toMatchObject({
        response: { code: "asset_id_invalid" },
      });
    }
    expect(await storedAsset(ASSET_A)).toEqual({ folderId: null, fileName: `${ASSET_A}.png` });
    // Typed in another case, the extension is still recognised.
    const renamed = await assetsService.updateMetadata(ASSET_A, { fileName: "NORTH KEEP.PNG" });
    expect(renamed).toMatchObject({ fileName: "NORTH KEEP.png", displayName: "NORTH KEEP" });
  });

  it("refuses a move naming an unknown folder or asset", async () => {
    await seedAsset(ASSET_A, null);
    await expect(assetsService.updateMetadata(ASSET_A, { folderId: ASSET_B })).rejects.toBeInstanceOf(
      FolderNotFoundError,
    );
    await expect(
      assetsService.updateMetadata(ASSET_B, { folderId: null }),
    ).rejects.toMatchObject({ response: { code: "asset_not_found" } });
  });

  it("answers folder_not_found when the destination vanishes before the write", async () => {
    const maps = await foldersService.create("Maps");
    await seedAsset(ASSET_A, null);
    const read = vi
      .spyOn(reads, "folderNameOf")
      .mockImplementation(async (id: string) => {
        const [row] = await testDb
          .select({ name: folders.name })
          .from(folders)
          .where(eq(folders.id, id));
        // Gone right after its name was read: only the foreign key of
        // the write can still refuse the move.
        await testDb.delete(folders).where(eq(folders.id, id));
        return row?.name;
      });
    await expect(assetsService.updateMetadata(ASSET_A, { folderId: maps.id })).rejects.toBeInstanceOf(
      FolderNotFoundError,
    );
    read.mockRestore();
    expect(await storedAsset(ASSET_A)).toEqual({ folderId: null, fileName: `${ASSET_A}.png` });
  });

  it("maps only the folder constraint to folder_not_found", () => {
    // The uploader's own foreign key failing (an account deleted
    // mid-transfer) must stay a fault, not a folder answer.
    expect(isForeignKeyViolationOf({ code: "23503", constraint_name: FOLDER_FK }, FOLDER_FK)).toBe(true);
    expect(
      isForeignKeyViolationOf(
        { code: "23503", constraint_name: "assets_uploaded_by_users_id_fk" },
        FOLDER_FK,
      ),
    ).toBe(false);
    expect(isForeignKeyViolationOf({ code: "23505" }, FOLDER_FK)).toBe(false);
  });

  it("keeps a label for a file named after its extension alone", async () => {
    // The library must never show an empty card label.
    await testDb.insert(assets).values({
      id: ASSET_B,
      s3Key: `assets/${ASSET_B}/original`,
      thumbnailKey: `assets/${ASSET_B}/thumbnail.webp`,
      fileName: ".png",
      contentType: "image/png",
      size: 1000,
      width: 100,
      height: 100,
    });
    const listed = await assetsService.list(1, 60);
    expect(listed.items[0]?.displayName).toBe(".png");
    // A leading dot reads as no extension at all: the rename replaces
    // the whole name.
    const renamed = await assetsService.updateMetadata(ASSET_B, { fileName: "north keep" });
    expect(renamed).toMatchObject({ fileName: "north keep", displayName: "north keep" });
    // Renaming back to ".png" from an extension-less name is accepted,
    // and the label still shows something.
    const still = await assetsService.updateMetadata(ASSET_B, { fileName: ".png" });
    expect(still).toMatchObject({ fileName: ".png", displayName: ".png" });
  });

  it("resolves the renamed view's folder from the written row", async () => {
    const maps = await foldersService.create("Maps");
    await seedAsset(ASSET_A, maps.id);
    const renamed = await assetsService.updateMetadata(ASSET_A, { fileName: "north keep" });
    expect(renamed.displayName).toBe("north keep");
    expect(renamed.folder).toEqual({ id: maps.id, name: "Maps" });
  });

  it("answers asset_not_found when the asset vanishes before the write", async () => {
    await seedAsset(ASSET_A, null);
    const original = (
      AssetsService.prototype as unknown as { rowById: (id: string) => Promise<unknown> }
    ).rowById;
    const read = vi.spyOn(reads, "rowById").mockImplementation(async (id: string) => {
      const row = await original.call(assetsService, id);
      // Deleted right after it was read: the write finds no row.
      await testDb.delete(assets).where(eq(assets.id, id));
      return row;
    });
    try {
      await expect(assetsService.updateMetadata(ASSET_A, { folderId: null })).rejects.toMatchObject({
        response: { code: "asset_not_found" },
      });
      await expect(assetsService.updateMetadata(ASSET_A, { fileName: "north keep" })).rejects.toMatchObject({
        response: { code: "asset_not_found" },
      });
    } finally {
      read.mockRestore();
    }
  });
});
