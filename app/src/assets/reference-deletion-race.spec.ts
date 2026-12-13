import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { BadRequestException } from "@nestjs/common";
import postgres from "postgres";
import { envSchema } from "@dm/schemas";
import { testDb, resetTables } from "../testing/test-db.js";
import { assetReferences, assets, entities } from "../database/schema.js";
import { writeAssetReferences } from "../entities/entities.service.js";
import { AssetInUseError } from "./asset-errors.js";
import { AssetsService } from "./assets.service.js";
import { FoldersService } from "./folders.service.js";
import type { SettingsService } from "../settings/settings.service.js";
import type { StorageService } from "./storage.service.js";

/**
 * An asset's deletion racing the writes that reference it (PR review of
 * 2026-12-11). Each race runs for real: a second connection holds its
 * half uncommitted, the code under test starts and is observed waiting
 * on the lock, then the second connection commits.
 */
describe("asset deletion racing reference writers", () => {
  const service = new AssetsService(
    testDb,
    envSchema.parse({}),
    {} as StorageService,
    { getMaxUploadMb: async () => 50 } as SettingsService,
    new FoldersService(testDb),
  );
  const ASSET_A = "9a4f0c1e-2b3d-4e5f-8a6b-7c8d9e0f1a2b";

  /** The other party of every race: one connection, one transaction. */
  const rival = postgres(envSchema.parse(process.env).DATABASE_URL, { max: 1 });
  let racing = false;

  async function beginRace(): Promise<void> {
    await rival`begin`;
    racing = true;
  }

  async function endRace(commit: boolean): Promise<void> {
    await (commit ? rival`commit` : rival`rollback`);
    racing = false;
  }

  /** The outcome of a promise, never left to reject unobserved. */
  function settle<T>(promise: Promise<T>) {
    return promise.then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error }),
    );
  }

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

  async function seedRecord(slug: string, fields: Record<string, unknown> = {}): Promise<string> {
    const [row] = await testDb
      .insert(entities)
      .values({ slug, type: "places", perimeter: "world", title: slug, fields })
      .returning();
    return row!.id;
  }

  /** Waits until a statement of the code under test waits for the lock
   * the rival holds: the race is engaged, the outcome is the commit's. */
  async function waitForEngagedRace(): Promise<void> {
    await vi.waitFor(
      async () => {
        const rows = await testDb.execute<{ waiting: number }>(
          sql`select count(*)::int as waiting from pg_locks where not granted`,
        );
        expect(rows[0]!.waiting).toBeGreaterThan(0);
      },
      { timeout: 5000, interval: 50 },
    );
  }

  beforeAll(resetTables);
  beforeEach(async () => {
    // A failed test may leave its race open: closing it here keeps the
    // truncate and the next race from waiting on it.
    if (racing) await endRace(false);
    await resetTables();
  });
  afterAll(async () => {
    if (racing) await endRace(false);
    await rival.end();
  });

  it("reports a reference as dangling when the asset's deletion lands during the sweep", async () => {
    await seedAsset(ASSET_A);
    // A record written behind the service's back names the asset —
    // the bypass the sweep exists for.
    await seedRecord("raced-place", { illustration: `/api/assets/${ASSET_A}` });
    await beginRace();
    await rival`delete from assets where id = ${ASSET_A}`;
    const sweep = settle(service.sweepUntrackedReferences());
    await waitForEngagedRace();
    await endRace(true);
    const outcome = await sweep;
    if (!outcome.ok) throw outcome.error;
    // The deletion won: the reference names nothing, nothing is created.
    expect(outcome.value).toMatchObject({ rowsCreated: 0, backfilled: [] });
    expect(outcome.value.dangling).toEqual([{ slug: "raced-place", assetId: ASSET_A }]);
  });

  it("answers asset_not_found when the asset's deletion lands during a save", async () => {
    await seedAsset(ASSET_A);
    const entityId = await seedRecord("saved-place");
    await beginRace();
    await rival`delete from assets where id = ${ASSET_A}`;
    const save = settle(
      testDb.transaction((tx) =>
        writeAssetReferences(tx, entityId, { illustration: `/api/assets/${ASSET_A}` }),
      ),
    );
    await waitForEngagedRace();
    await endRace(true);
    const outcome = await save;
    // The refusal an unknown id always gets — never the database's
    // foreign-key error.
    if (outcome.ok) throw new Error("the save succeeded over a deleted asset");
    expect(outcome.error).toBeInstanceOf(BadRequestException);
    expect((outcome.error as BadRequestException).getResponse()).toMatchObject({
      code: "asset_not_found",
    });
    const rows = await testDb.select().from(assetReferences);
    expect(rows).toEqual([]);
  });

  it("answers asset_in_use when a reference lands under a deletion", async () => {
    await seedAsset(ASSET_A);
    const entityId = await seedRecord("kept-place");
    // A save in progress holds the asset while it writes its reference.
    await beginRace();
    await rival`select id from assets where id = ${ASSET_A} for share`;
    const deletion = settle(service.delete(ASSET_A));
    await waitForEngagedRace();
    await rival`insert into asset_references (entity_id, asset_id) values (${entityId}::uuid, ${ASSET_A}::uuid)`;
    await endRace(true);
    const outcome = await deletion;
    if (outcome.ok) throw new Error("the deletion won over a live reference");
    expect(outcome.error).toBeInstanceOf(AssetInUseError);
    expect((outcome.error as AssetInUseError).getResponse()).toMatchObject({
      code: "asset_in_use",
      records: [{ slug: "kept-place", title: "kept-place" }],
    });
    // The asset survived, with its reference.
    const remaining = await testDb.select({ id: assets.id }).from(assets);
    expect(remaining).toEqual([{ id: ASSET_A }]);
    const references = await testDb
      .select()
      .from(assetReferences)
      .where(eq(assetReferences.assetId, ASSET_A));
    expect(references).toEqual([{ entityId, assetId: ASSET_A }]);
  });
});
