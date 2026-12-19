import { BadRequestException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { assets } from "../database/schema.js";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CatalogSourcesService } from "../catalog-sources/sources.service.js";
import { EntitiesService } from "../entities/entities.service.js";
import type { McpCaller } from "../mcp/mcp-tokens.service.js";
import { RelationshipsService } from "../relationships/relationships.service.js";
import {
  resetTables,
  seedInternalSource,
  seedMcpCaller,
  testDb,
} from "../testing/test-db.js";
import { offendingFieldKeys, ProposalsService } from "./proposals.service.js";

async function caller(scope: McpCaller["scope"]): Promise<McpCaller> {
  return seedMcpCaller(scope);
}

describe("offendingFieldKeys (pure)", () => {
  it("keeps only the touched top-level keys", () => {
    expect(
      offendingFieldKeys(
        [
          { path: "population" },
          { path: "statistics.hp" },
          { path: "", keys: ["bogus", "also_bogus"] },
          { path: "untouched" },
        ],
        new Set(["population", "statistics", "also_bogus"]),
      ).sort(),
    ).toEqual(["also_bogus", "population", "statistics"]);
  });
});

describe("ProposalsService (database)", () => {
  const entities = new EntitiesService(
    testDb,
    new RelationshipsService(testDb),
    new CatalogSourcesService(testDb),
  );
  const service = new ProposalsService(testDb, entities);
  let propose: McpCaller;

  beforeAll(resetTables);
  beforeEach(async () => {
    await resetTables();
    propose = await caller("propose");
    await entities.create({
      slug: "waterdeep",
      title: "Waterdeep",
      type: "places",
      perimeter: "world",
      fields: { public_description: "A city on the Sword Coast." },
    });
  });

  async function row(slug: string) {
    const rows = await testDb.execute<{
      title: string;
      tags: string[];
      fields: unknown;
      updated_at: Date;
    }>(sql`SELECT title, tags, fields, updated_at FROM entities WHERE slug = ${slug}`);
    return rows[0];
  }

  it("stores a proposal in the proposed status and leaves the record untouched", async () => {
    const before = await row("waterdeep");
    // The boundary: the creation path never reaches a record write.
    const writes = ["create", "update", "delete"].map((method) =>
      vi.spyOn(entities, method as "update"),
    );

    const created = await service.create(
      {
        slug: "waterdeep",
        content: { fields: { public_description: "The Jewel of the North." } },
        justification: "The text contradicts the nations record.",
      },
      propose,
    );

    expect(created).toMatchObject({
      entityId: (await entities.getBySlug("waterdeep")).id,
      status: "proposed",
      justification: "The text contradicts the nations record.",
      sourceTokenId: propose.tokenId,
      createdBy: propose.accountId,
    });
    expect(created.content).toEqual({
      fields: { public_description: "The Jewel of the North." },
    });
    expect(await row("waterdeep")).toEqual(before);
    for (const write of writes) expect(write).not.toHaveBeenCalled();
  });

  it("stores a partial content as given — a field value alone, no title or tags", async () => {
    const created = await service.create(
      { slug: "waterdeep", content: { fields: { public_description: "Changed." } }, justification: "why" },
      propose,
    );
    expect(Object.keys(created.content)).toEqual(["fields"]);
    expect(created.content).not.toHaveProperty("title");
    expect(created.content).not.toHaveProperty("tags");
  });

  it("refuses, naming the key, a field the template does not declare", async () => {
    let error: unknown;
    try {
      await service.create(
        { slug: "waterdeep", content: { fields: { bogus: "x" } }, justification: "why" },
        propose,
      );
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toMatchObject({
      code: "fields_invalid",
      issues: [{ path: "bogus" }],
    });
    expect((await testDb.execute(sql`SELECT id FROM proposals`)).length).toBe(0);
  });

  it("refuses, naming the key, a value the template does not accept", async () => {
    let error: unknown;
    try {
      // An object where the template declares prose.
      await service.create(
        { slug: "waterdeep", content: { fields: { public_description: { a: 1 } } }, justification: "why" },
        propose,
      );
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toMatchObject({
      code: "fields_invalid",
      issues: [{ path: "public_description" }],
    });
  });

  it("does not refuse a proposal for a violation it does not touch", async () => {
    // The stored record violates its template on a key the proposal
    // leaves alone — that is the audit's finding, not the proposal's.
    await testDb.execute(
      sql`UPDATE entities SET fields = fields || '{"legacy_key": "x"}' WHERE slug = 'waterdeep'`,
    );
    await expect(
      service.create(
        { slug: "waterdeep", content: { fields: { public_description: "Fine." } }, justification: "why" },
        propose,
      ),
    ).resolves.toMatchObject({ status: "proposed" });
  });

  it("refuses an external image in a touched field, whatever else the record holds", async () => {
    // The stored record violates its template on an untouched key: the
    // template check stops there, and must not hide the image check.
    const external = "![x](https://example.com/x.png)";
    await testDb.execute(
      sql`UPDATE entities SET fields = fields || '{"legacy_key": "x"}' WHERE slug = 'waterdeep'`,
    );
    const onLegacyRecord = service.create(
      { slug: "waterdeep", content: { fields: { public_description: external } }, justification: "why" },
      propose,
    );
    await expect(onLegacyRecord).rejects.toBeInstanceOf(BadRequestException);

    // The paired case: the same proposal on a clean record.
    await testDb.execute(
      sql`UPDATE entities SET fields = fields - 'legacy_key' WHERE slug = 'waterdeep'`,
    );
    const onCleanRecord = service.create(
      { slug: "waterdeep", content: { fields: { public_description: external } }, justification: "why" },
      propose,
    );
    await expect(onCleanRecord).rejects.toMatchObject({
      response: { code: "fields_invalid", issues: [{ path: "public_description" }] },
    });
    expect((await testDb.execute(sql`SELECT id FROM proposals`)).length).toBe(0);
  });

  it("refuses an image naming an asset the instance does not hold, and accepts one it does", async () => {
    const missing = "00000000-0000-0000-0000-000000000000";
    const held = "9a4f0c1e-2b3d-4e5f-8a6b-7c8d9e0f1a2b";
    const proposing = (id: string) =>
      service.create(
        {
          slug: "waterdeep",
          content: { fields: { public_description: `![map](/api/assets/${id})` } },
          justification: "why",
        },
        propose,
      );
    await expect(proposing(missing)).rejects.toMatchObject({
      response: { code: "fields_invalid", issues: [{ path: "public_description" }] },
    });
    expect((await testDb.execute(sql`SELECT id FROM proposals`)).length).toBe(0);

    // The paired case: the same proposal, an asset that exists.
    await testDb.insert(assets).values({
      id: held,
      s3Key: `assets/${held}/original`,
      thumbnailKey: `assets/${held}/thumbnail.webp`,
      fileName: "map.png",
      contentType: "image/png",
      size: 1000,
      width: 100,
      height: 100,
    });
    await expect(proposing(held)).resolves.toMatchObject({ status: "proposed" });
  });

  it("refuses an empty content and an absent justification", async () => {
    await expect(
      service.create({ slug: "waterdeep", content: {}, justification: "why" }, propose),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.create(
        { slug: "waterdeep", content: { title: "New" }, justification: " " },
        propose,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("refuses an unknown slug and creates nothing", async () => {
    await expect(
      service.create(
        { slug: "nowhere", content: { title: "New" }, justification: "why" },
        propose,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect((await testDb.execute(sql`SELECT id FROM proposals`)).length).toBe(0);
  });

  it("refuses, with the application's own refusal, a proposal on an imported record", async () => {
    await seedInternalSource();
    await (await new CatalogSourcesService(testDb).create({ name: "Open5e (SRD 5.2)" }));
    await entities.create({
      slug: "blinded",
      title: "Blinded",
      type: "conditions",
      perimeter: "world",
      fields: { pitch: "A condition." },
    });
    await testDb.execute(sql`
      UPDATE entities
      SET source_id = (SELECT id FROM catalog_sources WHERE name = 'Open5e (SRD 5.2)')
      WHERE slug = 'blinded'
    `);

    let error: unknown;
    try {
      await service.create(
        { slug: "blinded", content: { title: "Blinded!" }, justification: "why" },
        propose,
      );
    } catch (caught) {
      error = caught;
    }
    expect((error as BadRequestException).getResponse()).toMatchObject({
      code: "source_readonly",
    });
    expect(
      (await testDb.execute(sql`SELECT id FROM proposals WHERE justification = 'why' AND content ->> 'title' = 'Blinded!'`)).length,
    ).toBe(0);

    // The DM-authored fields stay proposable, as they stay editable.
    await expect(
      service.create(
        { slug: "blinded", content: { fields: { pitch: "Attack rolls against it have advantage." } }, justification: "why" },
        propose,
      ),
    ).resolves.toMatchObject({ status: "proposed" });
  });

  it("refuses on its own a caller below the propose scope — the second lock", async () => {
    for (const scope of ["read", "annotate"] as const) {
      await expect(
        service.create(
          { slug: "waterdeep", content: { title: "New" }, justification: "why" },
          await caller(scope),
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
    }
    expect((await testDb.execute(sql`SELECT id FROM proposals`)).length).toBe(0);
    expect(await row("waterdeep")).toMatchObject({ title: "Waterdeep" });
  });
});
