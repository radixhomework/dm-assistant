import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { reviewListsSchema, type ProposalContent } from "@dm/schemas";
import { AnnotationsService } from "../annotations/annotations.service.js";
import { CatalogSourcesService } from "../catalog-sources/sources.service.js";
import { assets } from "../database/schema.js";
import { EntitiesService } from "../entities/entities.service.js";
import type { McpCaller } from "../mcp/mcp-tokens.service.js";
import { ProposalsService } from "../proposals/proposals.service.js";
import { RelationshipsService } from "../relationships/relationships.service.js";
import { resetTables, seedInternalSource, seedMcpCaller, testDb } from "../testing/test-db.js";
import { REVIEW_HISTORY_LIMIT, ReviewService } from "./review.service.js";

const HELD_ASSET = "9a4f0c1e-2b3d-4e5f-8a6b-7c8d9e0f1a2b";

async function insertUser(displayName: string): Promise<string> {
  const id = crypto.randomUUID();
  await testDb.execute(
    sql`INSERT INTO users (id, email, username, display_name, password_hash)
        VALUES (${id}, ${`${id}@instance.local`}, ${id}, ${displayName}, 'x')`,
  );
  return id;
}

async function insertHeldAsset(): Promise<void> {
  await testDb.insert(assets).values({
    id: HELD_ASSET,
    s3Key: `assets/${HELD_ASSET}/original`,
    thumbnailKey: `assets/${HELD_ASSET}/thumbnail.webp`,
    fileName: "map.png",
    contentType: "image/png",
    size: 1000,
    width: 100,
    height: 100,
  });
}

describe("ReviewService (database)", () => {
  const entities = new EntitiesService(
    testDb,
    new RelationshipsService(testDb),
    new CatalogSourcesService(testDb),
  );
  const service = new ReviewService(testDb, entities);
  const creations = new ProposalsService(testDb, entities);
  const annotationsService = new AnnotationsService(testDb, entities);
  let harness: McpCaller;
  let dm: string;

  beforeAll(resetTables);
  beforeEach(async () => {
    await resetTables();
    harness = await seedMcpCaller("propose");
    dm = await insertUser("Benoît");
    await entities.create({
      slug: "waterdeep",
      title: "Waterdeep",
      type: "places",
      perimeter: "world",
      fields: { public_description: "A city on the Sword Coast." },
    });
  });

  function propose(content: ProposalContent, slug = "waterdeep", justification = "why") {
    return creations.create({ slug, content, justification }, harness);
  }

  function annotate(message: string, slug = "waterdeep") {
    return annotationsService.create({ slug, message }, harness);
  }

  /** The whole stored row: what "byte-identical" is checked against. */
  async function recordRow(slug: string): Promise<Record<string, unknown>> {
    const [row] = await testDb.execute<{ row: Record<string, unknown> }>(
      sql`SELECT to_jsonb(e) AS row FROM entities e WHERE slug = ${slug}`,
    );
    return row!.row;
  }

  /** A raw query hands timestamps back as text; only presence matters here. */
  async function decisionOf(proposalId: string) {
    const [row] = await testDb.execute<{
      status: string;
      decided_at: string | null;
      decided_by: string | null;
    }>(sql`SELECT status, decided_at, decided_by FROM proposals WHERE id = ${proposalId}`);
    return row!;
  }

  /** What a save leaves behind besides the row itself. */
  async function sideEffectsOf(slug: string) {
    const [row] = await testDb.execute<{ vector: string; tags: string[]; fields: unknown }>(
      sql`SELECT search_vector::text AS vector, tags, fields FROM entities WHERE slug = ${slug}`,
    );
    const mentions = await testDb.execute<{ target: string }>(
      sql`SELECT target_slug AS target FROM mentions
          WHERE entity_id = (SELECT id FROM entities WHERE slug = ${slug}) ORDER BY 1`,
    );
    const references = await testDb.execute<{ asset: string }>(
      sql`SELECT asset_id::text AS asset FROM asset_references
          WHERE entity_id = (SELECT id FROM entities WHERE slug = ${slug}) ORDER BY 1`,
    );
    return {
      ...row!,
      mentions: mentions.map((mention) => mention.target),
      assets: references.map((reference) => reference.asset),
    };
  }

  describe("listing", () => {
    it("lists the pending items, most recent first, each naming its record, author and token", async () => {
      const older = await propose({ fields: { public_description: "Older." } });
      await testDb.execute(
        sql`UPDATE proposals SET created_at = created_at - interval '1 minute' WHERE id = ${older.id}`,
      );
      const newer = await propose({ title: "Newer" });
      const annotation = await annotate("A flag.");

      const listed = reviewListsSchema.parse(await service.list("pending"));

      expect(listed.proposals.map((proposal) => proposal.id)).toEqual([newer.id, older.id]);
      expect(listed.annotations.map((item) => item.id)).toEqual([annotation.id]);
      expect(listed.proposals[1]).toMatchObject({
        id: older.id,
        status: "proposed",
        content: { fields: { public_description: "Older." } },
        justification: "why",
        record: { slug: "waterdeep", title: "Waterdeep", type: "places", perimeter: "world" },
        current: {
          title: "Waterdeep",
          tags: [],
          fields: { public_description: "A city on the Sword Coast." },
        },
        author: { id: harness.accountId, displayName: "DM" },
        token: { id: harness.tokenId, name: "harness" },
        decidedAt: null,
        decidedBy: null,
      });
    });

    it("carries what the content touches only — a title-only proposal names no field", async () => {
      const proposal = await propose({ title: "The Jewel of the North" });
      const [listed] = (await service.list("pending")).proposals;
      expect(listed?.id).toBe(proposal.id);
      expect(listed?.current).toEqual({
        title: "Waterdeep",
        tags: [],
        fields: {},
      });
    });

    it("keeps the decided items, with who decided what when", async () => {
      const proposal = await propose({ title: "The Jewel of the North" });
      const annotation = await annotate("A flag.");
      await service.accept(proposal.id, dm);
      await service.resolve(annotation.id, dm);

      const decided = reviewListsSchema.parse(await service.list("decided"));
      expect(decided.proposals).toHaveLength(1);
      expect(decided.proposals[0]).toMatchObject({
        id: proposal.id,
        status: "accepted",
        decidedBy: { id: dm, displayName: "Benoît" },
      });
      expect(decided.proposals[0]?.decidedAt).not.toBeNull();
      expect(decided.annotations[0]).toMatchObject({
        id: annotation.id,
        resolvedBy: { id: dm, displayName: "Benoît" },
      });
      // …and nothing decided is left in the pending lists.
      expect(await service.list("pending")).toEqual({ proposals: [], annotations: [] });
    });

    it("caps the decided list, the most recent decision first", async () => {
      const record = await entities.getBySlug("waterdeep");
      await testDb.execute(sql`
        INSERT INTO proposals (entity_id, content, justification, status, decided_at)
        SELECT ${record.id}, '{"title":"X"}'::jsonb, 'why', 'accepted', now() - (g || ' seconds')::interval
        FROM generate_series(1, ${REVIEW_HISTORY_LIMIT + 1}) AS g`);

      const { proposals } = await service.list("decided");
      expect(proposals).toHaveLength(REVIEW_HISTORY_LIMIT);
      expect(proposals[0]!.decidedAt! > proposals.at(-1)!.decidedAt!).toBe(true);
    });

    it("lists one record's items, whatever their state, and no other record's", async () => {
      await entities.create({
        slug: "neverwinter",
        title: "Neverwinter",
        type: "places",
        perimeter: "world",
        fields: {},
      });
      const pending = await propose({ title: "Waterdeep, revised" });
      const rejected = await propose({ fields: { public_description: "No." } });
      await service.reject(rejected.id, dm);
      const annotation = await annotate("A flag.");
      const elsewhere = await propose({ title: "Neverwinter, revised" }, "neverwinter");

      const bySlug = await service.listForRecord("waterdeep");
      expect(bySlug.proposals.map((proposal) => proposal.id).sort()).toEqual(
        [pending.id, rejected.id].sort(),
      );
      expect(bySlug.annotations.map((item) => item.id)).toEqual([annotation.id]);
      expect(bySlug.proposals.map((proposal) => proposal.id)).not.toContain(elsewhere.id);

      // The uuid addresses the same record.
      const byId = await service.listForRecord((await entities.getBySlug("waterdeep")).id);
      expect(byId).toEqual(bySlug);
    });

    it("still lists an item whose token and author are gone, without them", async () => {
      const proposal = await propose({ title: "The Jewel of the North" });
      await testDb.execute(sql`DELETE FROM users WHERE id = ${harness.accountId}`);

      const [listed] = (await service.list("pending")).proposals;
      expect(listed?.id).toBe(proposal.id);
      expect(listed?.token).toBeNull();
      expect(listed?.author).toBeNull();
    });
  });

  describe("counts", () => {
    it("counts what awaits, per kind, and nothing once decided", async () => {
      expect(await service.counts()).toEqual({ proposals: 0, annotations: 0 });

      const proposal = await propose({ title: "The Jewel of the North" });
      const annotation = await annotate("A flag.");
      expect(await service.counts()).toEqual({ proposals: 1, annotations: 1 });

      await service.reject(proposal.id, dm);
      await service.resolve(annotation.id, dm);
      expect(await service.counts()).toEqual({ proposals: 0, annotations: 0 });
    });
  });

  describe("accepting a proposal", () => {
    it("applies the change and keeps every other value, recording the decision", async () => {
      const proposal = await propose({
        title: "Waterdeep, the Jewel of the North",
        tags: ["Voyage"],
        fields: { public_description: "The Jewel of the North." },
      });

      await service.accept(proposal.id, dm);

      const record = await entities.getBySlug("waterdeep");
      expect(record).toMatchObject({
        title: "Waterdeep, the Jewel of the North",
        tags: ["voyage"],
        fields: { public_description: "The Jewel of the North." },
      });
      expect(await decisionOf(proposal.id)).toMatchObject({
        status: "accepted",
        decided_by: dm,
      });
      expect((await decisionOf(proposal.id)).decided_at).not.toBeNull();
    });

    it("leaves alone what a partial proposal does not name", async () => {
      await testDb.execute(
        sql`UPDATE entities SET tags = '{voyage,city}' WHERE slug = 'waterdeep'`,
      );
      const proposal = await propose({ fields: { public_description: "Revised." } });

      await service.accept(proposal.id, dm);

      expect(await entities.getBySlug("waterdeep")).toMatchObject({
        title: "Waterdeep",
        tags: ["voyage", "city"],
        fields: { public_description: "Revised." },
      });
    });

    it("saves the proposed record, never a record whose slug spells its uuid", async () => {
      // The decoy comes first in the table: a lookup by "slug or id"
      // would meet it before the target and save the wrong record.
      const targetId = crypto.randomUUID();
      await testDb.execute(
        sql`INSERT INTO entities (slug, type, perimeter, title, fields)
            VALUES (${targetId}, 'places', 'world', 'Decoy', '{}')`,
      );
      await testDb.execute(
        sql`INSERT INTO entities (id, slug, type, perimeter, title, fields)
            VALUES (${targetId}, 'target', 'places', 'world', 'Target', '{}')`,
      );
      const proposal = await propose({ title: "Decided" }, "target");

      await service.accept(proposal.id, dm);

      const titles = await testDb.execute<{ slug: string; title: string }>(
        sql`SELECT slug, title FROM entities
            WHERE id = ${targetId} OR slug = ${targetId}
            ORDER BY slug`,
      );
      expect(titles).toEqual([
        { slug: targetId, title: "Decoy" },
        { slug: "target", title: "Decided" },
      ]);
      expect(await decisionOf(proposal.id)).toMatchObject({ status: "accepted" });
    });

    it("is the manual save of the same values: vector, mentions and asset references", async () => {
      await entities.create({
        slug: "neverwinter",
        title: "Neverwinter",
        type: "places",
        perimeter: "world",
        fields: {},
      });
      await insertHeldAsset();
      // The twin starts as the record does; it receives the same change
      // by hand, the record through the proposal.
      await entities.create({
        slug: "twin",
        title: "Waterdeep",
        type: "places",
        perimeter: "world",
        fields: { public_description: "A city on the Sword Coast." },
      });
      const description = `The Jewel of the North. See @neverwinter. ![map](/api/assets/${HELD_ASSET})`;
      const proposal = await propose({ title: "The Jewel", tags: ["Voyage"], fields: { public_description: description } });

      await service.accept(proposal.id, dm);
      await entities.update("twin", { title: "The Jewel", tags: ["Voyage"], fields: { public_description: description } });

      expect(await sideEffectsOf("waterdeep")).toEqual(await sideEffectsOf("twin"));
      expect((await sideEffectsOf("waterdeep")).mentions).toEqual(["neverwinter"]);
      expect((await sideEffectsOf("waterdeep")).assets).toEqual([HELD_ASSET]);
    });

    it("refuses a content the template does not accept, leaving the record and the proposal untouched", async () => {
      const proposal = await propose({ fields: { public_description: "Fine." } });
      const before = await recordRow("waterdeep");
      // The record moved, or the template did: an object where prose is declared.
      await testDb.execute(
        sql`UPDATE proposals SET content = '{"fields":{"public_description":{"a":1}}}'::jsonb WHERE id = ${proposal.id}`,
      );

      await expect(service.accept(proposal.id, dm)).rejects.toMatchObject({
        response: { code: "fields_invalid", issues: [{ path: "public_description" }] },
      });
      expect(await recordRow("waterdeep")).toEqual(before);
      expect(await decisionOf(proposal.id)).toEqual({ status: "proposed", decided_at: null, decided_by: null });
    });

    it("refuses a record the edit form would refuse too", async () => {
      const proposal = await propose({ fields: { public_description: "Fine." } });
      // A violation on a key the proposal does not touch: the save path
      // validates the whole record, as a manual save does.
      await testDb.execute(
        sql`UPDATE entities SET fields = fields || '{"legacy_key": "x"}' WHERE slug = 'waterdeep'`,
      );
      const before = await recordRow("waterdeep");

      await expect(service.accept(proposal.id, dm)).rejects.toBeInstanceOf(BadRequestException);
      expect(await recordRow("waterdeep")).toEqual(before);
    });

    it("refuses an image whose asset no longer exists", async () => {
      await insertHeldAsset();
      const proposal = await propose({
        fields: { public_description: `![map](/api/assets/${HELD_ASSET})` },
      });
      const before = await recordRow("waterdeep");
      await testDb.execute(sql`DELETE FROM assets WHERE id = ${HELD_ASSET}`);

      await expect(service.accept(proposal.id, dm)).rejects.toMatchObject({
        response: { code: "asset_not_found" },
      });
      expect(await recordRow("waterdeep")).toEqual(before);
    });

    it("refuses, with the application's own refusal, a record that became read-only", async () => {
      await seedInternalSource();
      await new CatalogSourcesService(testDb).create({ name: "Open5e (SRD 5.2)" });
      await entities.create({
        slug: "blinded",
        title: "Blinded",
        type: "conditions",
        perimeter: "world",
        fields: { pitch: "A condition." },
      });
      const proposal = await propose({ title: "Blinded!" }, "blinded");
      // A later import rebinds the record to an external source.
      await testDb.execute(sql`
        UPDATE entities
        SET source_id = (SELECT id FROM catalog_sources WHERE name = 'Open5e (SRD 5.2)')
        WHERE slug = 'blinded'`);
      const before = await recordRow("blinded");

      await expect(service.accept(proposal.id, dm)).rejects.toMatchObject({
        response: { code: "source_readonly" },
      });
      expect(await recordRow("blinded")).toEqual(before);
      expect(await decisionOf(proposal.id)).toMatchObject({ status: "proposed" });
    });

    it("answers not found for an unknown proposal", async () => {
      await expect(service.accept(crypto.randomUUID(), dm)).rejects.toMatchObject({
        response: { code: "proposal_not_found" },
      });
      await expect(service.accept(crypto.randomUUID(), dm)).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe("rejecting and resolving", () => {
    it("rejects without touching the record, recording who and when", async () => {
      const proposal = await propose({ title: "Never this" });
      const before = await recordRow("waterdeep");

      await service.reject(proposal.id, dm);

      expect(await recordRow("waterdeep")).toEqual(before);
      const decision = await decisionOf(proposal.id);
      expect(decision.status).toBe("rejected");
      expect(decision.decided_by).toBe(dm);
      expect(decision.decided_at).not.toBeNull();
    });

    it("resolves without touching the record, and the annotation leaves the pending list", async () => {
      const annotation = await annotate("A flag.");
      const before = await recordRow("waterdeep");

      await service.resolve(annotation.id, dm);

      expect(await recordRow("waterdeep")).toEqual(before);
      expect(await service.list("pending")).toEqual({ proposals: [], annotations: [] });
      const [resolved] = (await service.list("decided")).annotations;
      expect(resolved).toMatchObject({
        id: annotation.id,
        resolvedBy: { id: dm, displayName: "Benoît" },
      });
      expect(resolved?.resolvedAt).not.toBeNull();
    });

    it("refuses a second decision and leaves the first one standing", async () => {
      const proposal = await propose({ title: "Once" });
      const other = await insertUser("Astriel");
      await service.accept(proposal.id, dm);
      const decided = await decisionOf(proposal.id);

      await expect(service.accept(proposal.id, other)).rejects.toMatchObject({
        response: { code: "proposal_already_decided" },
      });
      await expect(service.reject(proposal.id, other)).rejects.toMatchObject({
        response: { code: "proposal_already_decided" },
      });
      expect(await decisionOf(proposal.id)).toEqual(decided);

      const annotation = await annotate("A flag.");
      await service.resolve(annotation.id, dm);
      await expect(service.resolve(annotation.id, other)).rejects.toMatchObject({
        response: { code: "annotation_already_resolved" },
      });
    });

    it("answers not found for an unknown proposal or annotation", async () => {
      for (const action of [
        () => service.reject(crypto.randomUUID(), dm),
        () => service.accept(crypto.randomUUID(), dm),
      ]) {
        await expect(action()).rejects.toMatchObject({ response: { code: "proposal_not_found" } });
      }
      await expect(service.resolve(crypto.randomUUID(), dm)).rejects.toMatchObject({
        response: { code: "annotation_not_found" },
      });
    });

    it("treats a decided proposal as decided, not as gone", async () => {
      const proposal = await propose({ title: "Gone?" });
      await service.reject(proposal.id, dm);
      await expect(service.reject(proposal.id, dm)).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe("two acceptances at once", () => {
    it("applies the change once and refuses the other call", async () => {
      const other = await insertUser("Astriel");
      for (let round = 0; round < 3; round += 1) {
        const slug = `race-${round}`;
        await entities.create({
          slug,
          title: `Race ${round}`,
          type: "places",
          perimeter: "world",
          fields: {},
        });
        const proposal = await propose({ title: `Race ${round}, decided` }, slug);

        const outcome = await Promise.allSettled([
          service.accept(proposal.id, dm),
          service.accept(proposal.id, other),
        ]);

        expect(outcome.filter((result) => result.status === "fulfilled")).toHaveLength(1);
        const refused = outcome.find((result) => result.status === "rejected");
        expect(refused).toMatchObject({
          status: "rejected",
          reason: { response: { code: "proposal_already_decided" } },
        });
        expect(await entities.getBySlug(slug)).toMatchObject({ title: `Race ${round}, decided` });
        expect([dm, other]).toContain((await decisionOf(proposal.id)).decided_by);
      }
    });
  });
});
