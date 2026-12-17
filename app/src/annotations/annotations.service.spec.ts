import { BadRequestException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CatalogSourcesService } from "../catalog-sources/sources.service.js";
import { EntitiesService } from "../entities/entities.service.js";
import type { McpCaller } from "../mcp/mcp-tokens.service.js";
import { RelationshipsService } from "../relationships/relationships.service.js";
import { resetTables, seedMcpCaller, testDb } from "../testing/test-db.js";
import { AnnotationsService } from "./annotations.service.js";

async function caller(scope: McpCaller["scope"]): Promise<McpCaller> {
  return seedMcpCaller(scope);
}

describe("AnnotationsService (database)", () => {
  const entities = new EntitiesService(
    testDb,
    new RelationshipsService(testDb),
    new CatalogSourcesService(testDb),
  );
  const service = new AnnotationsService(testDb, entities);
  let annotate: McpCaller;

  beforeAll(resetTables);
  beforeEach(async () => {
    await resetTables();
    annotate = await caller("annotate");
    await entities.create({
      slug: "waterdeep",
      title: "Waterdeep",
      type: "places",
      perimeter: "world",
      fields: { public_description: "A city on the Sword Coast." },
    });
  });

  async function row(slug: string) {
    const rows = await testDb.execute<{ title: string; fields: unknown; updated_at: Date }>(
      sql`SELECT title, fields, updated_at FROM entities WHERE slug = ${slug}`,
    );
    return rows[0];
  }

  it("creates an unresolved coherence annotation and leaves the record untouched", async () => {
    const before = await row("waterdeep");
    // The boundary: the creation path never reaches a record write.
    const writes = ["create", "update", "delete"].map((method) =>
      vi.spyOn(entities, method as "update"),
    );

    const created = await service.create(
      { slug: "waterdeep", message: "The founding date differs from the nations record." },
      annotate,
    );

    expect(created).toMatchObject({
      entityId: (await entities.getBySlug("waterdeep")).id,
      kind: "coherence",
      message: "The founding date differs from the nations record.",
      resolvedAt: null,
      sourceTokenId: annotate.tokenId,
      createdBy: annotate.accountId,
    });
    expect(created.createdAt).toBeInstanceOf(Date);
    expect(await row("waterdeep")).toEqual(before);
    for (const write of writes) expect(write).not.toHaveBeenCalled();
  });

  it("refuses an unknown slug, naming it, and creates nothing", async () => {
    let error: unknown;
    try {
      await service.create({ slug: "nowhere", message: "a flag" }, annotate);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(NotFoundException);
    expect((error as Error).message).toContain("nowhere");
    expect((await testDb.execute(sql`SELECT id FROM annotations`)).length).toBe(0);
  });

  it("refuses a blank message", async () => {
    await expect(
      service.create({ slug: "waterdeep", message: "   " }, annotate),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("refuses on its own a read-only caller — the second lock", async () => {
    await expect(
      service.create({ slug: "waterdeep", message: "a flag" }, await caller("read")),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect((await testDb.execute(sql`SELECT id FROM annotations`)).length).toBe(0);
  });

  it("accepts a propose-scoped caller — the levels are cumulative", async () => {
    await expect(
      service.create({ slug: "waterdeep", message: "a flag" }, await caller("propose")),
    ).resolves.toMatchObject({ kind: "coherence" });
  });
});
