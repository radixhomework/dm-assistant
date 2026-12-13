import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { envSchema } from "@dm/schemas";
import { testDb, resetTables } from "../testing/test-db.js";
import { assetReferences, assets, entities } from "../database/schema.js";
import { AssetsService } from "./assets.service.js";
import { FoldersService } from "./folders.service.js";
import type { SettingsService } from "../settings/settings.service.js";
import type { StorageService } from "./storage.service.js";

/**
 * Untracked-reference sweep (assets change, task 7.6): records always
 * reach the store through EntitiesService, which tracks on every save —
 * so a record created through the service is already tracked and the
 * sweep must find nothing. Only a bypassed write (an export/import, a
 * manual UPDATE) can strand a reference; the sweep backfills it.
 */
describe("AssetsService.sweepUntrackedReferences", () => {
  const service = new AssetsService(
    testDb,
    envSchema.parse({}),
    {} as StorageService,
    { getMaxUploadMb: async () => 50 } as SettingsService,
    new FoldersService(testDb),
  );

  const ASSET_A = "9a4f0c1e-2b3d-4e5f-8a6b-7c8d9e0f1a2b";

  async function seedAsset(id: string): Promise<void> {
    await testDb.insert(assets).values({
      id,
      s3Key: `assets/${id}/original`,
      thumbnailKey: `assets/${id}/thumbnail.webp`,
      fileName: `${id}.png`,
      contentType: "image/png",
      size: 1000,
      width: 100,
      height: 100,
    });
  }

  /** A record written behind the service's back — the bypass the sweep
   * exists for. */
  async function seedRecord(slug: string, fields: Record<string, unknown>): Promise<string> {
    const [row] = await testDb
      .insert(entities)
      .values({ slug, type: "places", perimeter: "world", title: slug, fields })
      .returning();
    return row!.id;
  }

  beforeAll(resetTables);
  beforeEach(resetTables);

  it("finds nothing on a store written through the service", async () => {
    await seedAsset(ASSET_A);
    const { EntitiesService } = await import("../entities/entities.service.js");
    const { RelationshipsService } = await import("../relationships/relationships.service.js");
    const { CatalogSourcesService } = await import("../catalog-sources/sources.service.js");
    const entitiesService = new EntitiesService(
      testDb,
      new RelationshipsService(testDb),
      new CatalogSourcesService(testDb),
    );
    await entitiesService.create({
      slug: "tracked-place",
      type: "places",
      perimeter: "world" as const,
      title: "Tracked Place",
      fields: { illustration: `/api/assets/${ASSET_A}` },
    });
    const result = await service.sweepUntrackedReferences();
    expect(result).toMatchObject({ rowsCreated: 0, backfilled: [] });
  });

  it("backfills a reference stranded by a bypassed write, then finds nothing", async () => {
    await seedAsset(ASSET_A);
    const entityId = await seedRecord("bypassed-place", {
      illustration: `/api/assets/${ASSET_A}`,
    });
    const result = await service.sweepUntrackedReferences();
    expect(result.rowsCreated).toBe(1);
    expect(result.backfilled).toEqual([{ slug: "bypassed-place", assetId: ASSET_A }]);
    const rows = await testDb
      .select()
      .from(assetReferences)
      .where(eq(assetReferences.entityId, entityId));
    expect(rows).toEqual([{ entityId, assetId: ASSET_A }]);
    // The second run is a no-op.
    const again = await service.sweepUntrackedReferences();
    expect(again.rowsCreated).toBe(0);
  });

  it("leaves a dangling id alone and reports it as nothing created", async () => {
    await seedRecord("dangling-place", { illustration: `/api/assets/${ASSET_A}` });
    const result = await service.sweepUntrackedReferences();
    expect(result.rowsCreated).toBe(0);
    expect(result.backfilled).toEqual([]);
  });
});
