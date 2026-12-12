import { eq } from "drizzle-orm";
import { assetReferences, assets, entities } from "../database/schema.js";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import {
  resetTables,
  seedInternalSource,
  testDb,
} from "../testing/test-db.js";
import { CatalogSourcesService } from "../catalog-sources/sources.service.js";
import { SettingsService } from "../settings/settings.service.js";
import { ImportService } from "./import.service.js";

/** An Open5e v2-shaped element (SRD 2024 description entry). */
function element(key: string, name: string, desc: string) {
  return {
    key,
    name,
    descriptions: [{ desc, document: "srd-2024", gamesystem: "5e-2024" }],
  };
}

describe("ImportService (database)", () => {
  const sources = new CatalogSourcesService(testDb);
  const settings = new SettingsService(testDb);
  const importService = new ImportService(testDb, sources, settings);

  let externalId = "";
  let internalId = "";

  beforeAll(resetTables);
  beforeEach(async () => {
    await resetTables();
    await seedInternalSource();
    internalId = (await sources.list()).find((s) => s.internal)!.id;
    externalId = (await sources.create({ name: "Open5e (SRD 5.2)" })).id;
  });

  const catalog = "conditions" as const;
  const origin = () => ({ catalog, sourceId: externalId });

  it("previews new elements as new", async () => {
    const preview = await importService.preview(origin(), [
      element("blinded", "Blinded", "* You can't see."),
    ]);
    expect(preview.items).toEqual([
      { slug: "blinded", title: "Blinded", status: "new" },
    ]);
  });

  it("flags invalid elements with their reason, never blocking the run", async () => {
    const preview = await importService.preview(origin(), [
      element("blinded", "Blinded", "* You can't see."),
      { key: "broken" }, // no name at all
      "not-an-object",
    ]);
    expect(preview.items[0].status).toBe("new");
    expect(preview.items[1]).toMatchObject({
      slug: "broken",
      title: "",
      status: "skipped",
      reason: "invalid_element",
    });
    expect(preview.items[2]).toMatchObject({
      status: "skipped",
      reason: "invalid_element",
    });
  });

  it("recomputes asset references when an overwrite replaces the description", async () => {
    // The import writer joins the reference maintenance: an image the
    // dataset carried in the first import and dropped in the overwrite
    // releases its asset (PR review of 2026-12-06).
    const A = "9a4f0c1e-2b3d-4e5f-8a6b-7c8d9e0f1a2b";
    await testDb.insert(assets).values({
      id: A,
      s3Key: `assets/${A}/original`,
      thumbnailKey: `assets/${A}/thumbnail.webp`,
      fileName: "sigil.png",
      contentType: "image/png",
      size: 1000,
      width: 100,
      height: 100,
    });
    await importService.confirm(origin(), [
      element("blinded", "Blinded", `An eye ![sigil](/api/assets/${A}).`),
    ], []);
    const [created] = await testDb
      .select({ id: entities.id })
      .from(entities)
      .where(eq(entities.slug, "blinded"));
    const refsOf = async () =>
      (await testDb.select({ assetId: assetReferences.assetId }).from(assetReferences)).map(
        (row) => row.assetId,
      );
    expect(await refsOf()).toEqual([A]);
    // The overwrite replaces the description with plain text (the slug
    // must be accepted for the update path to run).
    await importService.confirm(origin(), [
      element("blinded", "Blinded", "Plain text, no image."),
    ], ["blinded"]);
    expect(await refsOf()).toEqual([]);
    void created;
  });

  it("reports an element naming an unknown asset without aborting the batch", async () => {
    // The reference maintenance refuses unknown assets; the import
    // contract keeps that refusal per element (PR review of 2026-12-07).
    const report = await importService.confirm(origin(), [
      element("blinded", "Blinded", "Valid plain text."),
      element("fatigued", "Fatigued", "An eye ![sigil](/api/assets/9a4f0c1e-2b3d-4e5f-8a6b-7c8d9e0f1a2b)."),
    ], []);
    expect(report.created).toBe(1);
    expect(report.skipped).toEqual([
      { slug: "fatigued", title: "Fatigued", reason: "asset_not_found" },
    ]);
    const blinded = await testDb
      .select({ title: entities.title })
      .from(entities)
      .where(eq(entities.slug, "blinded"));
    expect(blinded).toEqual([{ title: "Blinded" }]);
    // The refused element's writes rolled back with its savepoint: no
    // half-written record behind the "skipped" report.
    const fatigued = await testDb
      .select({ slug: entities.slug })
      .from(entities)
      .where(eq(entities.slug, "fatigued"));
    expect(fatigued).toEqual([]);
  });

  it("marks same-source existing records as pre-checked overwrites", async () => {
    await importService.confirm(origin(), [
      element("blinded", "Blinded", "* You can't see."),
    ], []);
    const preview = await importService.preview(origin(), [
      element("blinded", "Blinded (updated)", "* Rewritten."),
    ]);
    expect(preview.items[0]).toMatchObject({
      status: "overwrite",
      preChecked: true,
      existingTitle: "Blinded",
      existingSourceName: "Open5e (SRD 5.2)",
    });
  });

  it("offers records of another provenance as unchecked conflicts", async () => {
    await importService.confirm(origin(), [
      element("blinded", "Blinded", "* You can't see."),
    ], []);
    // The DM later re-creates the record by hand: Internal provenance.
    await testDb.execute(
      sql`UPDATE entities SET source_id = ${internalId} WHERE slug = 'blinded'`,
    );
    const preview = await importService.preview(origin(), [
      element("blinded", "Blinded", "* Rewritten."),
    ]);
    expect(preview.items[0]).toMatchObject({
      status: "conflict",
      preChecked: false,
      existingTitle: "Blinded",
      existingSourceName: "Internal",
    });
  });

  it("skips a slug held by a record of another type", async () => {
    await testDb.execute(sql`
      INSERT INTO entities (slug, type, perimeter, title)
      VALUES ('blinded', 'places', 'world', 'A place holding the slug')
    `);
    const preview = await importService.preview(origin(), [
      element("blinded", "Blinded", "* You can't see."),
    ]);
    expect(preview.items[0]).toMatchObject({
      status: "skipped",
      reason: "slug_taken",
      existingTitle: "A place holding the slug",
    });
  });

  it("skips rows that provably belong to another document", async () => {
    // An unfiltered Open5e list mixes sources: rows carrying text only
    // for another document skip — importing them would mislabel
    // third-party content under the importing source.
    const preview = await importService.preview(origin(), [
      { key: "a5e-bloodied", name: "Bloodied", descriptions: [{ desc: "EN Publishing text.", document: "a5e-ag" }] },
    ]);
    expect(preview.items[0]).toMatchObject({
      status: "skipped",
      reason: "no_text_for_document",
    });
  });

  it("imports textless rows of the chosen document as shells", async () => {
    // SRD base classes carry no prose (documented through their
    // features): they import as description-less records. A row of
    // another document stays out.
    const report = await importService.confirm(origin(), [
      { key: "srd-2024_fighter", name: "Fighter", desc: "", document: { key: "srd-2024" } },
      { key: "a5e_gambling-general", name: "Gambling General", desc: "", document: { key: "a5e-ag" } },
    ], []);
    expect(report).toMatchObject({ created: 1 });
    expect(report.skipped).toEqual([
      // The preview slug follows the normalized charset even for
      // skipped rows.
      { slug: "a5e-gambling-general", title: "Gambling General", reason: "no_text_for_document" },
    ]);
    const record = await testDb.execute<{ fields: Record<string, string>; slug: string }>(
      sql`SELECT slug, fields FROM entities WHERE title = 'Fighter'`,
    );
    expect(record[0].slug).toBe("srd-2024-fighter");
    expect(record[0].fields).toEqual({});
  });

  it("flags duplicate slugs inside one dataset", async () => {
    const preview = await importService.preview(origin(), [
      element("blinded", "Blinded", "* First."),
      element("blinded", "Blinded again", "* Second."),
    ]);
    expect(preview.items[0].status).toBe("new");
    expect(preview.items[1]).toMatchObject({
      status: "skipped",
      reason: "duplicate_in_dataset",
    });
  });

  it("creates imported records bound to the importing source", async () => {
    const report = await importService.confirm(origin(), [
      element("blinded", "Blinded", "* You can't see."),
      element("charmed", "Charmed", "* Charmed..."),
    ], []);
    expect(report).toMatchObject({ created: 2, updated: 0 });
    const record = await testDb.execute<{
      title: string;
      source_id: string;
      fields: { public_description: string };
    }>(sql`SELECT title, source_id, fields FROM entities WHERE slug = 'blinded'`);
    expect(record[0]).toMatchObject({
      title: "Blinded",
      source_id: externalId,
      fields: { public_description: "* You can't see." },
    });
  });

  it("refuses to run under the Internal source or a disabled source", async () => {
    await expect(
      importService.preview({ catalog, sourceId: internalId }, []),
    ).rejects.toMatchObject({ response: { code: "import_invalid_payload" } });
    await sources.update(externalId, { disabled: true });
    await expect(importService.preview(origin(), [])).rejects.toMatchObject({
      response: { code: "import_invalid_payload" },
    });
  });

  it("overwrites accepted same-source records, preserving DM-authored fields", async () => {
    await importService.confirm(origin(), [
      element("blinded", "Blinded", "* You can't see."),
    ], []);
    // The DM authored a Pitch and a private note on the imported record.
    await testDb.execute(sql`
      UPDATE entities
      SET fields = jsonb_set(fields, '{pitch}', '"The DM hook."')
      WHERE slug = 'blinded'
    `);

    const report = await importService.confirm(origin(), [
      element("blinded", "Blinded (v2)", "* Rewritten text."),
    ], ["blinded"]);
    expect(report).toMatchObject({ created: 0, updated: 1, skipped: [] });
    const rows = await testDb.execute<{
      title: string;
      source_id: string;
      fields: Record<string, string>;
    }>(sql`SELECT title, source_id, fields FROM entities WHERE slug = 'blinded'`);
    expect(rows[0].title).toBe("Blinded (v2)");
    expect(rows[0].source_id).toBe(externalId);
    expect(rows[0].fields["public_description"]).toBe("* Rewritten text.");
    expect(rows[0].fields["pitch"]).toBe("The DM hook.");
  });

  it("leaves an unaccepted overwrite untouched and reports it", async () => {
    await importService.confirm(origin(), [
      element("blinded", "Blinded", "* You can't see."),
    ], []);
    const report = await importService.confirm(origin(), [
      element("blinded", "Blinded (v2)", "* Rewritten text."),
    ], []);
    expect(report.updated).toBe(0);
    expect(report.skipped).toEqual([
      { slug: "blinded", title: "Blinded (v2)", reason: "not_accepted" },
    ]);
    const rows = await testDb.execute<{ title: string }>(
      sql`SELECT title FROM entities WHERE slug = 'blinded'`,
    );
    expect(rows[0].title).toBe("Blinded");
  });

  it("rebinds a confirmed cross-source overwrite and preserves DM fields", async () => {
    // An internal record the DM authored a Pitch on, imported over from
    // the external source: the DM confirms the conflict explicitly.
    await testDb.execute(sql`
      INSERT INTO entities (slug, type, perimeter, title, fields, source_id)
      VALUES ('blinded', 'conditions', 'world', 'Blinded',
              '{"pitch": "The DM hook.", "public_description": "DM version."}', ${internalId})
    `);

    const report = await importService.confirm(origin(), [
      element("blinded", "Blinded", "* SRD text."),
    ], ["blinded"]);
    expect(report).toMatchObject({ created: 0, updated: 1, skipped: [] });
    const rows = await testDb.execute<{
      source_id: string;
      fields: Record<string, string>;
    }>(sql`SELECT source_id, fields FROM entities WHERE slug = 'blinded'`);
    // The badge names the data's true origin; the DM-authored Pitch is
    // preserved while the source-derived description holds the dataset.
    expect(rows[0].source_id).toBe(externalId);
    expect(rows[0].fields["pitch"]).toBe("The DM hook.");
    expect(rows[0].fields["public_description"]).toBe("* SRD text.");
  });


  describe("purge (source-scoped removal)", () => {
    async function bindRecord(slug: string, type: string, sourceId: string): Promise<void> {
      await testDb.execute(sql`
        INSERT INTO entities (slug, type, perimeter, title, source_id)
        VALUES (${slug}, ${type}, 'world', ${slug}, ${sourceId})
      `);
    }

    it("previews only the records of one catalog under one source", async () => {
      await bindRecord("blinded", "conditions", externalId);
      await bindRecord("dm-condition", "conditions", internalId);
      await bindRecord("a-place", "places", externalId);

      const items = await importService.purgePreview("conditions", externalId);
      expect(items.map((item) => item.slug)).toEqual(["blinded"]);
    });

    it("deletes the accepted slugs in one transaction and blocks hierarchy children", async () => {
      await bindRecord("blocked-one", "conditions", externalId);
      await bindRecord("removed-one", "conditions", externalId);
      // A chapter attaching itself to the first record blocks its purge,
      // mirroring the per-record delete guard.
      await testDb.execute(sql`
        INSERT INTO entities (slug, type, perimeter, title)
        VALUES ('attaching-chapter', 'chapter', 'campaign', 'Attaching chapter')
      `);
      await testDb.execute(sql`
        INSERT INTO relationships (from_id, to_id, kind)
        VALUES ((SELECT id FROM entities WHERE slug = 'attaching-chapter'),
                (SELECT id FROM entities WHERE slug = 'blocked-one'), 'campaign')
      `);

      const report = await importService.purgeConfirm(
        "conditions",
        externalId,
        ["blocked-one", "removed-one"],
      );
      expect(report).toEqual({
        deleted: 1,
        blocked: [{ slug: "blocked-one", reason: "children" }],
      });
      const rows = await testDb.execute<{ slug: string }>(
        sql`SELECT slug FROM entities WHERE slug IN ('blocked-one', 'removed-one')`,
      );
      expect(rows.map((row) => row.slug)).toEqual(["blocked-one"]);
    });

    it("purges legacy rows whose slug carries underscores", async () => {
      // Early imports stored Open5e keys verbatim — the purge accepts
      // the stored slug text so the DM can clean them out and re-import
      // under the normalized charset.
      await testDb.execute(sql`
        INSERT INTO entities (slug, type, perimeter, title, source_id)
        VALUES ('srd-2024_blinded', 'conditions', 'world', 'Blinded', ${externalId})
      `);
      const report = await importService.purgeConfirm(
        "conditions",
        externalId,
        ["srd-2024_blinded"],
      );
      expect(report).toEqual({ deleted: 1, blocked: [] });
    });

    it("refuses to run under the Internal source", async () => {
      await expect(
        importService.purgePreview("conditions", internalId),
      ).rejects.toMatchObject({ response: { code: "import_invalid_payload" } });
      await expect(
        importService.purgeConfirm("conditions", internalId, ["blinded"]),
      ).rejects.toMatchObject({ response: { code: "import_invalid_payload" } });
    });
  });

  it("keeps the search vector consistent with the imported fields", async () => {
    await importService.confirm(origin(), [
      element("blinded", "Blinded", "* You cannot see anything."),
    ], []);
    const rows = await testDb.execute<{ search_vector: string }>(
      sql`SELECT search_vector::text AS search_vector FROM entities WHERE slug = 'blinded'`,
    );
    // The vector is lexeme text, not empty: the description was indexed.
    expect(rows[0].search_vector.length).toBeGreaterThan(0);
    expect(rows[0].search_vector).toContain("see");
  });
});
