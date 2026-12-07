import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { envSchema } from "@dm/schemas";
import { eq } from "drizzle-orm";
import { resetTables, testDb } from "../testing/test-db.js";
import { assetReferences, assets } from "../database/schema.js";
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
 * destination is validated before any byte moves; a move updates only
 * the folder metadata — the gateway path and the record references are
 * untouched.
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

  const ASSET_A = "9a4f0c1e-2b3d-4e5f-8a6b-7c8d9e0f1a2b";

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

  beforeAll(resetTables);
  beforeEach(resetTables);

  it("carries the folder of each asset in the listing", async () => {
    const maps = await foldersService.create("Maps");
    await seedAsset(ASSET_A, maps.id);
    const page = await assetsService.list(1, 60);
    expect(page.items[0]?.folder).toEqual({ id: maps.id, name: "Maps" });
    // Uncategorized when no folder.
    await seedAsset("0b1e2f3a-4c5d-4e5f-8a9b-0c1d2e3f4a5b", null);
    const all = await assetsService.list(1, 60);
    expect(all.items.map((asset) => asset.folder?.name ?? null)).toEqual([null, "Maps"]);
  });

  it("filters the listing by folder and by uncategorized", async () => {
    const maps = await foldersService.create("Maps");
    await seedAsset(ASSET_A, maps.id);
    await seedAsset("0b1e2f3a-4c5d-4e5f-8a9b-0c1d2e3f4a5b", null);
    const inFolder = await assetsService.list(1, 60, { id: maps.id });
    expect(inFolder.items.map((asset) => asset.id)).toEqual([ASSET_A]);
    expect(inFolder.total).toBe(1);
    const uncategorized = await assetsService.list(1, 60, "none");
    expect(uncategorized.items.map((asset) => asset.id)).toEqual([
      "0b1e2f3a-4c5d-4e5f-8a9b-0c1d2e3f4a5b",
    ]);
  });

  it("refuses an upload naming an unknown folder before any transfer", async () => {
    await expect(
      assetsService.upload({
        id: ASSET_A,
        fileName: "map.png",
        body: null as never,
        userId: "8fcf0d98-7a53-40ad-b33d-9a2743a58559",
        folderId: "0b1e2f3a-4c5d-4e5f-8a9b-0c1d2e3f4a5b",
      }),
    ).rejects.toBeInstanceOf(FolderNotFoundError);
    // Nothing was stored.
    const rows = await testDb.select().from(assets);
    expect(rows).toEqual([]);
  });

  it("moves an asset without touching its references", async () => {
    const maps = await foldersService.create("Maps");
    await seedAsset(ASSET_A, null);
    const record = await entitiesService.create({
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
    const moved = await assetsService.move(ASSET_A, maps.id);
    expect(moved.folder).toEqual({ id: maps.id, name: "Maps" });
    expect(moved.path).toBe(`/api/assets/${ASSET_A}`);
    expect(await testDb.select().from(assetReferences).where(eq(assetReferences.assetId, ASSET_A)))
      .toEqual(before);
    // Stored fields untouched — the sheet keeps rendering the image.
    const stored = await entitiesService.getBySlug("kept-place");
    expect(stored.fields.illustration).toBe(`/api/assets/${ASSET_A}`);
    void record;
  });

  it("moves an asset back to uncategorized", async () => {
    const maps = await foldersService.create("Maps");
    await seedAsset(ASSET_A, maps.id);
    const moved = await assetsService.move(ASSET_A, null);
    expect(moved.folder).toBeNull();
    const rows = await testDb
      .select({ folderId: assets.folderId })
      .from(assets)
      .where(eq(assets.id, ASSET_A));
    expect(rows[0]?.folderId).toBeNull();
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
    const renamed = await assetsService.rename(ASSET_A, "north keep");
    expect(renamed.fileName).toBe("north keep.png");
    expect(renamed.displayName).toBe("north keep");
    expect(renamed.path).toBe(`/api/assets/${ASSET_A}`);
    // The reference survives untouched.
    const refs = await testDb
      .select({ assetId: assetReferences.assetId })
      .from(assetReferences);
    expect(refs).toEqual([{ assetId: ASSET_A }]);
    // A name already carrying the extension is stored as-is.
    const again = await assetsService.rename(ASSET_A, "north keep.png");
    expect(again.fileName).toBe("north keep.png");
    // An empty display name is refused.
    await expect(assetsService.rename(ASSET_A, "   ")).rejects.toThrow();
  });

  it("refuses a move naming an unknown folder or asset", async () => {
    await seedAsset(ASSET_A, null);
    await expect(
      assetsService.move(ASSET_A, "0b1e2f3a-4c5d-4e5f-8a9b-0c1d2e3f4a5b"),
    ).rejects.toBeInstanceOf(FolderNotFoundError);
    await expect(
      assetsService.move("0b1e2f3a-4c5d-4e5f-8a9b-0c1d2e3f4a5b", null),
    ).rejects.toThrow(/asset_not_found/);
  });
});
