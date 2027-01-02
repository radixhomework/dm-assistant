import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resetTables, seedInternalSource, testDb } from "../testing/test-db.js";
import type { Db } from "../database/database.module.js";
import { EntitiesService } from "../entities/entities.service.js";
import { RelationshipsService } from "../relationships/relationships.service.js";
import { CatalogSourcesService } from "../catalog-sources/sources.service.js";
import { AuditService } from "./audit.service.js";
import { StorageService } from "../assets/storage.service.js";
import { assets, mentions } from "../database/schema.js";
import type { Env } from "@dm/schemas";
import { sql } from "drizzle-orm";

describe("AuditService.inventory", () => {
  const entitiesService = new EntitiesService(
    testDb,
    new RelationshipsService(testDb),
    new CatalogSourcesService(testDb),
  );
  const auditService = new AuditService(testDb);

  // Catalog-type records bind the seeded built-in Internal source.
  beforeAll(async () => {
    await resetTables();
    await seedInternalSource();
  });
  beforeEach(async () => {
    await resetTables();
    await seedInternalSource();
  });

  async function createRecord(input: {
    slug: string;
    title: string;
    type: string;
    fields?: Record<string, unknown>;
  }) {
    return entitiesService.create({
      slug: input.slug,
      title: input.title,
      type: input.type,
      perimeter: "world",
      tags: [],
      fields: input.fields ?? {},
    });
  }

  it("lists an annotated marker with its note and field, grouped by record", async () => {
    await createRecord({
      slug: "ecole-de-magie",
      title: "École de magie",
      type: "places",
      fields: {
        public_description: "La plus ancienne école. [TO BE SPECIFIED: founding date]",
      },
    });

    const inventory = await auditService.inventory({});
    expect(inventory.recordCount).toBe(1);
    expect(inventory.markerCount).toBe(1);
    expect(inventory.records).toEqual([
      {
        id: inventory.records[0].id,
        slug: "ecole-de-magie",
        title: "École de magie",
        type: "places",
        markers: [{ fieldKey: "public_description", note: "founding date" }],
      },
    ]);
  });

  it("lists a bare marker with no note, including from short-text fields", async () => {
    await createRecord({
      slug: "gardon",
      title: "Gardon",
      type: "fauna",
      fields: { pitch: "[TO BE SPECIFIED]" },
    });

    const inventory = await auditService.inventory({});
    expect(inventory.records[0].markers).toEqual([
      { fieldKey: "pitch", note: "" },
    ]);
  });

  it("lists a marker written in an event date's era, under its field", async () => {
    await createRecord({
      slug: "fondation-de-la-cite",
      title: "Fondation de la cité",
      type: "events",
      fields: { start: { era: "[TO BE SPECIFIED: the era's name]", year: 342 } },
    });

    const inventory = await auditService.inventory({});
    expect(inventory.markerCount).toBe(1);
    expect(inventory.records[0].markers).toEqual([
      { fieldKey: "start.era", note: "the era's name" },
    ]);
  });

  it("ignores marker-like bracketed text and non-text values", async () => {
    await createRecord({
      slug: "verrou-du-lac",
      title: "Verrou du lac",
      type: "places",
      fields: {
        public_description: "A [TO BE SPECIFIEDX] typo and a [to be specified] variant.",
        // population accepts any string but is not a text field: the
        // marker-looking value stays stored, never inventoried.
        population: "[TO BE SPECIFIED: a numeric string is not prose]",
        place_type: "city",
      },
    });

    expect(await auditService.inventory({})).toEqual({
      records: [],
      recordCount: 0,
      markerCount: 0,
    });
  });

  it("groups several markers per record and orders records by title", async () => {
    await createRecord({
      slug: "archipel-du-nord",
      title: "Archipel du Nord",
      type: "places",
      fields: {
        public_description: "[TO BE SPECIFIED: map]",
        private_description: "[TO BE SPECIFIED]",
      },
    });
    await createRecord({
      slug: "basilic",
      title: "Basilic",
      type: "fauna",
      fields: { pitch: "[TO BE SPECIFIED: diet]" },
    });

    const inventory = await auditService.inventory({});
    expect(inventory.recordCount).toBe(2);
    expect(inventory.markerCount).toBe(3);
    expect(inventory.records.map((record) => record.title)).toEqual([
      "Archipel du Nord",
      "Basilic",
    ]);
  });

  it("filters by template type with accurate counts", async () => {
    await createRecord({
      slug: "archipel-du-nord",
      title: "Archipel du Nord",
      type: "places",
      fields: { public_description: "[TO BE SPECIFIED: map]" },
    });
    await createRecord({
      slug: "basilic",
      title: "Basilic",
      type: "fauna",
      fields: { pitch: "[TO BE SPECIFIED: diet]" },
    });

    const inventory = await auditService.inventory({ type: "fauna" });
    expect(inventory.recordCount).toBe(1);
    expect(inventory.markerCount).toBe(1);
    expect(inventory.records[0].slug).toBe("basilic");
  });

  it("answers an empty inventory with zero counts when nothing is pending", async () => {
    await createRecord({
      slug: "ville",
      title: "Ville haute",
      type: "places",
      fields: { public_description: "Tout est spécifié." },
    });
    expect(await auditService.inventory({})).toEqual({
      records: [],
      recordCount: 0,
      markerCount: 0,
    });
    expect(await auditService.inventory({ type: "works" })).toEqual({
      records: [],
      recordCount: 0,
      markerCount: 0,
    });
  });

  it("reflects saves: an edited record leaves the inventory", async () => {
    await createRecord({
      slug: "foret-noire",
      title: "Forêt noire",
      type: "natural-landmarks",
      fields: { public_description: "Une forêt. [TO BE SPECIFIED: dangers]" },
    });
    const before = await auditService.inventory({});
    expect(before.recordCount).toBe(1);
    expect(before.markerCount).toBe(1);
    expect(before.records[0].slug).toBe("foret-noire");

    // The DM resolves the gap by editing the record (charter rule 2) —
    // the scan runs at query time, so the next read is already clean.
    await entitiesService.update("foret-noire", {
      fields: { public_description: "Une forêt aux dangers répertoriés." },
    });
    expect(await auditService.inventory({})).toEqual({
      records: [],
      recordCount: 0,
      markerCount: 0,
    });
  });
});

describe("AuditService coherence checks", () => {
  const entitiesService = new EntitiesService(
    testDb,
    new RelationshipsService(testDb),
    new CatalogSourcesService(testDb),
  );
  const auditService = new AuditService(testDb);

  beforeEach(async () => {
    await resetTables();
    await seedInternalSource();
  });

  async function createRecord(input: {
    slug: string;
    title: string;
    type: string;
    fields?: Record<string, unknown>;
  }) {
    return entitiesService.create({
      slug: input.slug,
      title: input.title,
      type: input.type,
      perimeter: "world",
      tags: [],
      fields: input.fields ?? {},
    });
  }

  describe("dead links", () => {
    it("reports a mention whose target matches no record", async () => {
      await createRecord({
        slug: "tour-nord",
        title: "Tour Nord",
        type: "places",
        // The mention of a not-yet-existing slug: the row is stored
        // referencing the target by slug text, so it is a dead link.
        fields: { public_description: "Gardée par le gardien de @vieux-donjon." },
      });
      expect(await auditService.deadLinks()).toMatchObject({
        count: 1,
        links: [expect.objectContaining({ slug: "tour-nord", targetSlug: "vieux-donjon" })],
      });

      // Creating the target revives the link — no dead link anymore.
      await createRecord({ slug: "vieux-donjon", title: "Vieux Donjon", type: "places" });
      expect(await auditService.deadLinks()).toEqual({ links: [], count: 0 });
    });

    it("stays silent on live targets and is read-only", async () => {
      await createRecord({ slug: "cite", title: "Cité", type: "places" });
      await createRecord({
        slug: "port",
        title: "Port",
        type: "places",
        fields: { public_description: "Voir @cite." },
      });
      expect(await auditService.deadLinks()).toEqual({ links: [], count: 0 });
      // Read-only: the mention row is intact, nothing corrected.
      const rows = await testDb
        .select({ n: sql<number>`count(*)::int` })
        .from(mentions);
      expect(rows[0].n).toBe(1);
    });
  });

  describe("orphans", () => {
    it("lists a record nothing points to", async () => {
      await createRecord({ slug: "ermitage", title: "Ermitage", type: "places" });
      expect(await auditService.orphans()).toEqual({
        count: 1,
        records: [expect.objectContaining({ slug: "ermitage", title: "Ermitage", type: "places" })],
      });
    });

    it("spares a record mentioned by another, but not a self-mention", async () => {
      await createRecord({ slug: "phare", title: "Phare", type: "places" });
      await createRecord({
        slug: "gabier",
        title: "Gabier",
        type: "characters-and-entities",
        fields: { public_description: "Voir @phare." },
      });
      expect(await auditService.orphans()).toEqual({
        count: 1,
        records: [expect.objectContaining({ slug: "gabier", title: "Gabier", type: "characters-and-entities" })],
      });

      await createRecord({
        slug: "solo",
        title: "Solo",
        type: "places",
        fields: { public_description: "Note @solo." },
      });
      const orphans = await auditService.orphans();
      // solo stays orphaned (its only mention is its own), gabier too
      // (mentioning @phare is outgoing — nothing points at gabier).
      expect(orphans.records.map((record) => record.slug)).toEqual(["gabier", "solo"]);
    });

    it("spares a scene placed in the hierarchy (outgoing hierarchy link)", async () => {
      await createRecord({ slug: "campagne-1", title: "Campagne 1", type: "campaign" });
      await createRecord({ slug: "chapitre-1", title: "Chapitre 1", type: "chapter" });
      await createRecord({ slug: "scene-1", title: "Scène 1", type: "scene" });
      // The hierarchy types live under `<type>-<slug>` (the service
      // prefixes a bare slug).
      await new RelationshipsService(testDb).attachReference(
        "scene-1",
        "chapter",
        (await entitiesService.getBySlug("chapter-chapitre-1")).id,
      );
      const orphans = await auditService.orphans();
      // Placed scene spared (its outgoing hierarchy link), its parent
      // spared (the incoming one); the campaign stays orphaned.
      expect(orphans.records.map((record) => record.slug)).toEqual(["campaign-campagne-1"]);
    });

    it("keeps an unpointed nation orphaned despite its capital reference", async () => {
      await createRecord({ slug: "cite-capitale", title: "Cité capitale", type: "places" });
      await createRecord({ slug: "royaume", title: "Royaume", type: "nations" });
      await new RelationshipsService(testDb).attachReference(
        "royaume",
        "capital",
        "cite-capitale",
      );
      // The capital link is an ordinary outgoing reference: it places
      // nothing, so the nation nothing points at stays an orphan. Only
      // the capital, which receives the link, is linked.
      expect(await auditService.orphans()).toEqual({
        count: 1,
        records: [expect.objectContaining({ slug: "royaume", type: "nations" })],
      });
    });
  });

  describe("template violations", () => {
    it("reports an out-of-enum value", async () => {
      await createRecord({ slug: "bourg", title: "Bourg", type: "places", fields: {} });
      // The service would reject an unknown enum value on write; the
      // audit guards the stored JSONB drifting from the template.
      // Written straight into the stored JSONB, past the service.
      await testDb.execute(
        sql`UPDATE entities SET fields = jsonb_set(fields, '{place_type}', '"fortress"') WHERE slug = 'bourg'`,
      );
      const report = await auditService.templateViolations();
      expect(report.violations).toEqual([
        expect.objectContaining({ slug: "bourg", fieldKey: "place_type", reason: "out_of_enum" }),
      ]);
    });

    it("reports an unrecognized key", async () => {
      await createRecord({ slug: "stray", title: "Stray", type: "places", fields: {} });
      await testDb.execute(
        sql`UPDATE entities SET fields = fields || '{"not_a_field": 1}'::jsonb WHERE slug = 'stray'`,
      );
      const report = await auditService.templateViolations();
      expect(report.violations).toEqual([
        expect.objectContaining({ slug: "stray", fieldKey: "not_a_field", reason: "unrecognized_key" }),
      ]);
    });

    it("reports a wrong shape", async () => {
      await createRecord({ slug: "shape", title: "Shape", type: "events", fields: {} });
      await testDb.execute(
        sql`UPDATE entities SET fields = '{"start": "not-a-date"}'::jsonb WHERE slug = 'shape'`,
      );
      const report = await auditService.templateViolations();
      expect(report.violations[0]).toMatchObject({ slug: "shape", reason: "invalid_shape" });
    });

    it("reports a stored JSON null as a wrong shape, not as an empty object", async () => {
      await createRecord({ slug: "nul", title: "Nul", type: "places", fields: {} });
      // The column refuses SQL NULL but stores the JSON value null.
      await testDb.execute(
        sql`UPDATE entities SET fields = 'null'::jsonb WHERE slug = 'nul'`,
      );
      const report = await auditService.templateViolations();
      expect(report.violations).toEqual([
        expect.objectContaining({
          slug: "nul",
          reason: "invalid_shape",
          // A root-level issue names no field.
          fieldKey: "",
        }),
      ]);
      expect(report.count).toBe(1);
    });

    it("stays silent on a valid record and reports an unknown template", async () => {
      await createRecord({
        slug: "cite-ok",
        title: "Cité OK",
        type: "places",
        fields: { place_type: "city", public_description: "Propre." },
      });
      expect(await auditService.templateViolations()).toEqual({ violations: [], count: 0 });

      await testDb.execute(
        sql`UPDATE entities SET type = 'no-such-template' WHERE slug = 'cite-ok'`,
      );
      expect(await auditService.templateViolations()).toEqual({
        violations: [
          expect.objectContaining({ slug: "cite-ok", reason: "unknown_template" }),
        ],
        count: 1,
      });
    });
  });

  describe("asset anomalies", () => {
    /** A store holding `keys` and nothing else: every other key is
     * confirmed absent when the check asks. */
    function storageWithKeys(keys: string[]): StorageService {
      const stored = new Set(keys);
      return {
        listKeys: async () => keys,
        exists: async (_bucket: string, key: string) => stored.has(key),
      } as unknown as StorageService;
    }

    async function insertAsset(id: string, s3Key: string, thumbnailKey: string) {
      await testDb.insert(assets).values({
        id,
        s3Key,
        thumbnailKey,
        fileName: id + ".png",
        contentType: "image/png",
        size: 10,
        width: 1,
        height: 1,
      });
    }

    it("reports objects without a row and rows without their object", async () => {
      await insertAsset("11111111-1111-4111-8111-111111111111", "orig-key", "thumb-key");
      const audited = new AuditService(testDb, storageWithKeys(["thumb-key", "ghost-key"]), {} as Env);

      const report = await audited.assetAnomalies();
      expect(report.count).toBe(2);
      expect(report.anomalies).toContainEqual({ kind: "object_without_row", key: "ghost-key" });
      expect(report.anomalies).toContainEqual({
        kind: "row_without_object",
        id: "11111111-1111-4111-8111-111111111111",
        fileName: "11111111-1111-4111-8111-111111111111.png",
        side: "original",
        key: "orig-key",
      });
    });

    it("names the thumbnail side separately from the original", async () => {
      await insertAsset("22222222-2222-4222-8222-222222222222", "orig-key", "lost-thumb");
      const audited = new AuditService(testDb, storageWithKeys(["orig-key"]), {} as Env);
      expect(await audited.assetAnomalies()).toEqual({
        count: 1,
        anomalies: [
          {
            kind: "row_without_object",
            id: "22222222-2222-4222-8222-222222222222",
            fileName: "22222222-2222-4222-8222-222222222222.png",
            side: "thumbnail",
            key: "lost-thumb",
          },
        ],
      });
    });

    it("stays silent when rows and objects agree", async () => {
      await insertAsset("33333333-3333-4333-8333-333333333333", "orig-key", "thumb-key");
      const audited = new AuditService(
        testDb,
        storageWithKeys(["orig-key", "thumb-key"]),
        {} as Env,
      );
      expect(await audited.assetAnomalies()).toEqual({ anomalies: [], count: 0 });
    });

    it("reports no anomaly for a deleted asset waiting in the trash area", async () => {
      await insertAsset("44444444-4444-4444-8444-444444444444", "orig-key", "thumb-key");
      // A deleted asset's objects, moved aside until a backup covers their
      // loss: neither orphans nor missing objects.
      const audited = new AuditService(
        testDb,
        storageWithKeys([
          "orig-key",
          "thumb-key",
          "trash/assets/gone/original",
          "trash/assets/gone/thumbnail.webp",
        ]),
        {} as Env,
      );
      expect(await audited.assetAnomalies()).toEqual({ anomalies: [], count: 0 });
    });

    /** The audit's database, with `afterRowsRead` run between its rows
     * read (the query that orders by file name) and whatever follows:
     * the deterministic instant of an upload committing mid-check. */
    function dbCommittingAfterRowsRead(afterRowsRead: () => Promise<void>): Db {
      const track = (builder: unknown): unknown =>
        new Proxy(builder as object, {
          get(inner, name) {
            const member = Reflect.get(inner, name, inner);
            if (typeof member !== "function") return member;
            return (...args: unknown[]) => {
              const next = member.apply(inner, args);
              if (name !== "orderBy") return track(next);
              return {
                then: async (
                  resolve: (rows: unknown) => unknown,
                  reject: (error: unknown) => unknown,
                ) => {
                  try {
                    const rows = await next;
                    await afterRowsRead();
                    return resolve(rows);
                  } catch (error) {
                    return reject(error);
                  }
                },
              };
            };
          },
        });
      return new Proxy(testDb, {
        get(target, prop, receiver) {
          const member = Reflect.get(target, prop, receiver);
          return typeof member === "function" ? (...args: unknown[]) => track(member.apply(target, args)) : member;
        },
      }) as unknown as Db;
    }

    it("does not report an upload that commits between the rows read and the confirmation", async () => {
      // The store lists both objects of an asset; its row commits only
      // after the audit has read the rows — the rows read misses it.
      const audited = new AuditService(
        dbCommittingAfterRowsRead(() => insertAsset("44444444-4444-4444-8444-444444444444", "orig-key", "thumb-key")),
        storageWithKeys(["orig-key", "thumb-key"]),
        {} as Env,
      );
      expect(await audited.assetAnomalies()).toEqual({ anomalies: [], count: 0 });
    });

    it("does not report an object the store holds again at confirmation", async () => {
      await insertAsset("55555555-5555-4555-8555-555555555555", "orig-key", "thumb-key");
      // The listing missed the thumbnail (a re-run thumbnail finished
      // writing after it); the lookup at confirmation finds it.
      const audited = new AuditService(
        testDb,
        {
          listKeys: async () => ["orig-key"],
          exists: async () => true,
        } as unknown as StorageService,
        {} as Env,
      );
      expect(await audited.assetAnomalies()).toEqual({ anomalies: [], count: 0 });
    });

    it("ignores objects listed before their asset finishes deleting", async () => {
      await insertAsset("88888888-8888-4888-8888-888888888888", "orig-key", "thumb-key");
      const audited = new AuditService(
        testDb,
        {
          listKeys: async () => {
            await testDb.delete(assets);
            return ["orig-key", "thumb-key"];
          },
          exists: async () => false,
        } as unknown as StorageService,
        {} as Env,
      );
      expect(await audited.assetAnomalies()).toEqual({ anomalies: [], count: 0 });
    });

    it("ignores a missing object when its row is deleted during confirmation", async () => {
      await insertAsset("99999999-9999-4999-8999-999999999999", "orig-key", "thumb-key");
      const audited = new AuditService(
        testDb,
        {
          listKeys: async () => ["orig-key"],
          exists: async () => {
            await testDb.delete(assets);
            return false;
          },
        } as unknown as StorageService,
        {} as Env,
      );
      expect(await audited.assetAnomalies()).toEqual({ anomalies: [], count: 0 });
    });

    it("reports only the candidates the confirmation upholds", async () => {
      await insertAsset("66666666-6666-4666-8666-666666666666", "orig-key", "lost-thumb");
      const audited = new AuditService(
        testDb,
        {
          listKeys: async () => ["orig-key", "ghost-key"],
          exists: async (_bucket: string, key: string) => key !== "lost-thumb",
        } as unknown as StorageService,
        {} as Env,
      );
      expect(await audited.assetAnomalies()).toEqual({
        count: 2,
        anomalies: [
          expect.objectContaining({ kind: "row_without_object", side: "thumbnail", key: "lost-thumb" }),
          { kind: "object_without_row", key: "ghost-key" },
        ],
      });
    });

    it("rejects when the store fails at confirmation instead of reporting absences", async () => {
      await insertAsset("77777777-7777-4777-8777-777777777777", "orig-key", "thumb-key");
      const audited = new AuditService(
        testDb,
        {
          listKeys: async () => [],
          exists: async () => {
            throw new Error("store unavailable");
          },
        } as unknown as StorageService,
        {} as Env,
      );
      // An outage is not an absence: the check fails, and runAudit
      // reports it as an errored slot rather than two missing objects.
      await expect(audited.assetAnomalies()).rejects.toThrow("store unavailable");
    });
  });

  describe("runAudit", () => {
    it("composes the five slots from current data", async () => {
      await createRecord({
        slug: "cite",
        title: "Cité",
        type: "places",
        fields: {
          public_description: "Voir @disparu. [TO BE SPECIFIED: clef]",
        },
      });
      const audited = new AuditService(
        testDb,
        { listKeys: async () => [] } as unknown as StorageService,
        {} as Env,
      );
      const report = await audited.runAudit();
      expect(report.deadLinks).toMatchObject({ ok: true, count: 1 });
      expect(report.orphans).toMatchObject({ ok: true, count: 1 });
      expect(report.templateViolations).toMatchObject({ ok: true, count: 0 });
      expect(report.assetAnomalies).toMatchObject({ ok: true, count: 0 });
      expect(report.gaps).toMatchObject({ ok: true, pendingCount: 1 });
    });

    it("isolates a failing check — the others come through", async () => {
      await createRecord({ slug: "cite", title: "Cité", type: "places" });
      const audited = new AuditService(
        testDb,
        {
          listKeys: async () => {
            throw new Error("storage unavailable");
          },
        } as unknown as StorageService,
        {} as Env,
      );
      const report = await audited.runAudit();
      expect(report.assetAnomalies).toEqual({ ok: false, error: "asset_anomalies" });
      expect(report.deadLinks).toMatchObject({ ok: true, count: 0 });
      expect(report.orphans).toMatchObject({ ok: true, count: 1 });
    });

    it("logs the counts on the scheduled run", async () => {
      const logged: string[] = [];
      const audited = new AuditService(
        testDb,
        { listKeys: async () => [] } as unknown as StorageService,
        {} as Env,
      );
      Object.assign(audited, {
        logger: { log: (message: string) => logged.push(message), error: () => {} },
      });
      await createRecord({
        slug: "cite",
        title: "Cité",
        type: "places",
        fields: { public_description: "Voir @disparu." },
      });
      await audited.scheduledRun();
      expect(logged[0]).toContain("dead_links=1");
      expect(logged[0]).toContain("gaps=0");
    });
  });
});
