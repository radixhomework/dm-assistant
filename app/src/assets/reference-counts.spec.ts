import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { envSchema } from "@dm/schemas";
import { testDb, resetTables } from "../testing/test-db.js";
import { assets } from "../database/schema.js";
import { AssetsService } from "./assets.service.js";
import { FoldersService } from "./folders.service.js";
import { EntitiesService } from "../entities/entities.service.js";
import { RelationshipsService } from "../relationships/relationships.service.js";
import { CatalogSourcesService } from "../catalog-sources/sources.service.js";
import type { SettingsService } from "../settings/settings.service.js";
import type { StorageService } from "./storage.service.js";

/**
 * The library reference counts (task 11.1): the listing answers the
 * number of records referencing each asset, and follows saves and
 * record deletions exactly.
 */
describe("asset listing reference counts", () => {
  const assetsService = new AssetsService(
    testDb,
    envSchema.parse({}),
    {} as StorageService,
    { getMaxUploadMb: async () => 50 } as SettingsService,
    new FoldersService(testDb),
  );
  const entitiesService = new EntitiesService(
    testDb,
    new RelationshipsService(testDb),
    new CatalogSourcesService(testDb),
  );

  const ASSET_A = "9a4f0c1e-2b3d-4e5f-8a6b-7c8d9e0f1a2b";

  async function countOf(): Promise<number> {
    const page = await assetsService.list(1, 60);
    return page.items.find((asset) => asset.id === ASSET_A)?.referenceCount ?? -1;
  }

  beforeAll(resetTables);
  beforeEach(resetTables);

  it("counts 2 after two records reference the asset, then 1 after one record is deleted", async () => {
    // Seeded asset row (the S3 objects are not needed for the counts).
    await testDb.insert(assets).values({
      id: ASSET_A,
      s3Key: `assets/${ASSET_A}/original`,
      thumbnailKey: `assets/${ASSET_A}/thumbnail.webp`,
      fileName: "map.png",
      contentType: "image/png",
      size: 1000,
      width: 100,
      height: 100,
    });
    // Two records reference the same asset (illustration + prose image).
    const first = await entitiesService.create({
      slug: "first-place",
      type: "places",
      perimeter: "world" as const,
      title: "First Place",
      fields: { illustration: `/api/assets/${ASSET_A}` },
    });
    await entitiesService.create({
      slug: "second-scene",
      type: "scene",
      perimeter: "campaign" as const,
      title: "Second Scene",
      fields: { dm_summary: `![map](/api/assets/${ASSET_A})` },
    });
    expect(await countOf()).toBe(2);
    // Deleting one record releases one reference.
    await entitiesService.delete("first-place");
    expect(await countOf()).toBe(1);
    void first;
  });
});
