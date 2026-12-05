import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resetTables, seedInternalSource, testDb } from "../testing/test-db.js";
import { EntitiesService } from "../entities/entities.service.js";
import { RelationshipsService } from "../relationships/relationships.service.js";
import { CatalogSourcesService } from "../catalog-sources/sources.service.js";
import { AuditService } from "./audit.service.js";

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
