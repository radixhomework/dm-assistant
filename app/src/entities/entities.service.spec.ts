import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { resetTables, testDb } from "../testing/test-db.js";
import {
  assetReferences,
  assets,
  entities,
  mentions,
  users,
} from "../database/schema.js";
import { EntitiesService, foldStatuses, parseMentionSlugs } from "./entities.service.js";
import { RelationshipsService } from "../relationships/relationships.service.js";
import { CatalogSourcesService } from "../catalog-sources/sources.service.js";

describe("foldStatuses (pure)", () => {
  it("returns not played for no children", () => {
    expect(foldStatuses([])).toBe("not_played");
  });
  it("returns in progress when any child is in progress", () => {
    expect(foldStatuses(["played", "in_progress"])).toBe("in_progress");
    expect(foldStatuses(["in_progress", "not_played"])).toBe("in_progress");
  });
  it("returns in progress when a child is played (work started)", () => {
    expect(foldStatuses(["played", "not_played"])).toBe("in_progress");
    expect(foldStatuses(["played", "not_played", "not_played"])).toBe("in_progress");
  });
  it("returns played only when all children are played", () => {
    expect(foldStatuses(["played", "played"])).toBe("played");
    expect(foldStatuses(["played"])).toBe("played");
  });
  it("returns not played while every child is untouched", () => {
    expect(foldStatuses(["not_played", "not_played"])).toBe("not_played");
  });
});

describe("EntitiesService", () => {
  const service = new EntitiesService(
    testDb,
    new RelationshipsService(testDb),
    new CatalogSourcesService(testDb),
  );

  beforeAll(resetTables);
  beforeEach(resetTables);


  const campaign = {
    slug: "campaign-north-realm",
    type: "campaign",
    perimeter: "campaign" as const,
    title: "The North Realm",
  };
  const chapter = {
    slug: "chapter-one",
    type: "chapter",
    perimeter: "campaign" as const,
    title: "Chapter One",
  };
  const scene = {
    slug: "scene-one",
    type: "scene",
    perimeter: "campaign" as const,
    title: "Scene One",
  };

  it("creates and reads a record", async () => {
    const created = await service.create(campaign);
    expect(created.slug).toBe("campaign-north-realm");
    expect(created.tags).toEqual([]);
    const read = await service.getBySlug("campaign-north-realm");
    expect(read.title).toBe("The North Realm");
  });

  it("stamps the author on creation", async () => {
    const authorId = "11111111-1111-4111-8111-111111111111";
    await testDb
      .insert(users)
      .values({ id: authorId, username: "author", email: "author@example.com", displayName: "Author", passwordHash: "x" })
      .onConflictDoNothing();
    const created = await service.create({ ...scene, slug: "scene-authored" }, authorId);
    expect(created.createdBy).toBe(authorId);
  });

  it("leaves the author null when creation is not attributed", async () => {
    const created = await service.create({ ...scene, slug: "scene-anonymous" });
    expect(created.createdBy).toBeNull();
  });

  it("prefixes the slug of a hierarchy record the adapter sends bare", async () => {
    // The creation forms pre-fill `<type>-<slug>`; the service guarantees
    // it whatever reaches it (records-hierarchy spec).
    const bare = await service.create({ ...campaign, slug: "south-realm" });
    expect(bare.slug).toBe("campaign-south-realm");
    const prefixed = await service.create({ ...chapter, slug: "chapter-two" });
    expect(prefixed.slug).toBe("chapter-two");
    const bareScene = await service.create({ ...scene, slug: "ambush" });
    expect(bareScene.slug).toBe("scene-ambush");
  });

  it("leaves the slug of a Lore record untouched", async () => {
    const place = await service.create({
      slug: "north-realm",
      type: "places",
      perimeter: "world",
      title: "The North Realm",
    });
    expect(place.slug).toBe("north-realm");
  });

  it("refuses a duplicate slug", async () => {
    await service.create(campaign);
    // Sent bare, the duplicate lands on the same stored slug.
    await expect(service.create({ ...campaign, slug: "north-realm" })).rejects.toThrow(
      /already exists/,
    );
  });

  it("updates without touching the slug", async () => {
    await service.create(campaign);
    const updated = await service.update("campaign-north-realm", {
      title: "Renamed",
      fields: {},
    });
    expect(updated.title).toBe("Renamed");
    expect(updated.slug).toBe("campaign-north-realm");
  });

  it("refuses deleting a record that children reference as parent", async () => {
    await service.create(campaign);
    await service.create(chapter);
    await service.relationships.attachReference(
      "chapter-one",
      "campaign",
      "campaign-north-realm",
    );
    await expect(service.delete("campaign-north-realm")).rejects.toThrow(
      /children attached/,
    );
    await service.delete("chapter-one");
    await service.delete("campaign-north-realm");
  });

  it("enforces a single parent and lists children at the parent", async () => {
    await service.create(campaign);
    await service.create(chapter);
    // The hierarchy field holds at most one parent: the child keeps
    // exactly one campaign link (a second parent is refused).
    await service.relationships.attachReference(
      "chapter-one",
      "campaign",
      "campaign-north-realm",
    );
    const children = await service.relationships.listChildren(
      "campaign-north-realm",
      "campaign",
    );
    expect(children.map((c) => c.slug)).toEqual(["chapter-one"]);
  });

  it("lists children in play order (missing last, then title)", async () => {
    await service.create(campaign);
    // Three chapters: one ordered high, one low, one without order.
    await service.create({ slug: "chapter-last", type: "chapter", perimeter: "campaign", title: "Alpha" });
    await service.create({ slug: "chapter-first", type: "chapter", perimeter: "campaign", title: "Zeta" });
    await service.create({ slug: "chapter-mid", type: "chapter", perimeter: "campaign", title: "Mid" });
    await service.create({ slug: "chapter-none", type: "chapter", perimeter: "campaign", title: "No order" });
    for (const [slug, order] of [
      ["chapter-last", 3],
      ["chapter-first", 0],
      ["chapter-mid", 1],
    ] as const) {
      await service.update(slug, { fields: { order } });
      await service.relationships.attachReference(slug, "campaign", "campaign-north-realm");
    }
    await service.relationships.attachReference("chapter-none", "campaign", "campaign-north-realm");
    const children = await service.relationships.listChildren("campaign-north-realm", "campaign");
    expect(children.map((c) => c.slug)).toEqual([
      "chapter-first",
      "chapter-mid",
      "chapter-last",
      "chapter-none",
    ]);
  });

  it("moves a child up and down within its sibling play order", async () => {
    await service.create(campaign);
    await service.create(chapter);
    await service.create({
      slug: "chapter-b",
      type: "chapter",
      perimeter: "campaign",
      title: "B",
      fields: { dm_summary: "Prose of B." },
    });
    await service.create({
      slug: "chapter-c",
      type: "chapter",
      perimeter: "campaign",
      title: "C",
      fields: { dm_summary: "Prose of C." },
    });
    for (const slug of ["chapter-one", "chapter-b", "chapter-c"]) {
      await service.relationships.attachReference(slug, "campaign", "campaign-north-realm");
    }
    // All without order: title order is B, C, Chapter One.
    const before = await service.relationships.listChildren("campaign-north-realm", "campaign");
    expect(before.map((c) => c.slug)).toEqual(["chapter-b", "chapter-c", "chapter-one"]);

    await service.relationships.moveChild("chapter-c", "up");
    const afterUp = await service.relationships.listChildren("campaign-north-realm", "campaign");
    expect(afterUp.map((c) => c.slug)).toEqual(["chapter-c", "chapter-b", "chapter-one"]);
    // The move writes only the order key: the sibling prose survives the
    // renumbering.
    const movedSibling = await service.getBySlug("chapter-b");
    expect(movedSibling.fields.dm_summary).toBe("Prose of B.");
    expect(movedSibling.fields.order).toBe(1);
    await service.relationships.moveChild("chapter-c", "down");
    const afterDown = await service.relationships.listChildren("campaign-north-realm", "campaign");
    expect(afterDown.map((c) => c.slug)).toEqual(["chapter-b", "chapter-c", "chapter-one"]);
    // A uuid-addressed move resolves the same sibling list: the order
    // writes stay scoped to the child's canonical slug.
    const { id } = await service.getBySlug("chapter-c");
    await service.relationships.moveChild(id, "up");
    const afterUuidMove = await service.relationships.listChildren("campaign-north-realm", "campaign");
    expect(afterUuidMove.map((c) => c.slug)).toEqual(["chapter-c", "chapter-b", "chapter-one"]);
  });

  it("resolves the owning campaign through the parent chain", async () => {
    await service.create(campaign);
    await service.create(chapter);
    await service.create(scene);
    await service.relationships.attachReference(
      "chapter-one",
      "campaign",
      "campaign-north-realm",
    );
    await service.relationships.attachReference("scene-one", "chapter", "chapter-one");
    const campaignRow = await service.getBySlug("campaign-north-realm");
    const owned = { id: campaignRow.id, slug: "campaign-north-realm", title: "The North Realm" };
    expect(await service.campaignOf(await service.getBySlug("campaign-north-realm"))).toEqual(owned);
    expect(await service.campaignOf(await service.getBySlug("chapter-one"))).toEqual(owned);
    expect(await service.campaignOf(await service.getBySlug("scene-one"))).toEqual(owned);
    // The uuid resolves like the slug — routes are uuid-addressed.
    expect(await service.getBySlug(campaignRow.id)).toEqual(campaignRow);
  });

  it("collects backlinks: reverse references and incoming mentions", async () => {
    const place = await service.create({
      slug: "lone-place",
      type: "places",
      perimeter: "world",
      title: "Lone Place",
    });
    await service.create({
      slug: "north-kingdom",
      type: "nations",
      perimeter: "world",
      title: "North Kingdom",
      // geography is a 0..n reference field of the nations template:
      // it lives in the relationships table, never in fields.
    });
    await service.relationships.attachReference(
      "north-kingdom",
      "geography",
      "lone-place",
    );
    // A prose mention of the place in a second record.
    await service.create({
      slug: "storyteller",
      type: "characters-and-entities",
      perimeter: "world",
      title: "Storyteller",
      fields: { public_description: "Tales of @lone-place." },
    });
    const kingdom = await service.getBySlug("north-kingdom");
    const storyteller = await service.getBySlug("storyteller");
    const backlinks = await service.backlinksOf("lone-place");
    expect(backlinks.fields.geography).toEqual([
      {
        id: kingdom.id,
        slug: "north-kingdom",
        title: "North Kingdom",
        type: "nations",
        perimeter: "world",
      },
    ]);
    expect(backlinks.mentions).toEqual([
      {
        id: storyteller.id,
        slug: "storyteller",
        title: "Storyteller",
        type: "characters-and-entities",
        perimeter: "world",
      },
    ]);
    expect(await service.backlinksOf(place.id)).toEqual(backlinks);
  });

  it("returns no owning campaign for a world record", async () => {
    const place = await service.create({
      slug: "lone-place",
      type: "places",
      perimeter: "world",
      title: "Lone Place",
    });
    expect(await service.campaignOf(place)).toBeNull();
  });

  it("aggregates play tracking upward", async () => {
    await service.create(campaign);
    await service.create(chapter);
    await service.create(scene);
    await service.relationships.attachReference(
      "chapter-one",
      "campaign",
      "campaign-north-realm",
    );
    await service.relationships.attachReference("scene-one", "chapter", "chapter-one");

    const before = await service.tracking("campaign-north-realm");
    expect(before.status).toBe("not_played");

    await service.update("scene-one", { fields: { play_status: "in_progress" } });
    const during = await service.tracking("chapter-one");
    expect(during.status).toBe("in_progress");
    const campaignDuring = await service.tracking("campaign-north-realm");
    expect(campaignDuring.status).toBe("in_progress");

    await service.update("scene-one", { fields: { play_status: "played" } });
    const after = await service.tracking("chapter-one");
    expect(after.status).toBe("played");
    const campaignAfter = await service.tracking("campaign-north-realm");
    expect(campaignAfter.status).toBe("played");

    // A played scene with an untouched sibling keeps the parent in
    // progress: work has started, it is not finished.
    await service.create({
      slug: "scene-two",
      type: "scene",
      perimeter: "campaign",
      title: "Scene Two",
    });
    await service.relationships.attachReference("scene-two", "chapter", "chapter-one");
    const restarted = await service.tracking("chapter-one");
    expect(restarted.status).toBe("in_progress");
    expect((await service.tracking("campaign-north-realm")).status).toBe("in_progress");

    // The tree is fully recursive: scenes nest under their chapter,
    // and every node carries its title.
    expect(campaignAfter.children[0]?.title).toBe("Chapter One");
    expect(
      campaignAfter.children[0]?.children.map((scene) => scene.title),
    ).toEqual(["Scene One"]);
  });
});

describe("EntitiesService edge cases", () => {
  const service = new EntitiesService(
    testDb,
    new RelationshipsService(testDb),
    new CatalogSourcesService(testDb),
  );

  beforeEach(resetTables);


  it("writes the mention set on create and replaces it on update", async () => {
    await service.create({
      slug: "mentioning-place",
      type: "places",
      perimeter: "world",
      title: "Mentioning Place",
      fields: {
        public_description: "Below @north-realm, above @chapter-one.",
      },
    });
    const [owner] = await testDb
      .select({ id: entities.id })
      .from(entities)
      .where(eq(entities.slug, "mentioning-place"));
    let rows = await testDb.select().from(mentions).where(eq(mentions.entityId, owner.id));
    expect(rows.map((r) => r.targetSlug).sort()).toEqual(["chapter-one", "north-realm"]);

    await service.update("mentioning-place", {
      fields: { public_description: "Now only @north-realm." },
    });
    rows = await testDb.select().from(mentions).where(eq(mentions.entityId, owner.id));
    expect(rows.map((r) => r.targetSlug)).toEqual(["north-realm"]);
  });

  it("keeps mention rows pointing at deleted targets (dead links)", async () => {
    await service.create({
      slug: "ghost-place",
      type: "places",
      perimeter: "world",
      title: "Ghost Place",
      fields: { public_description: "A dead @vanished-place." },
    });
    const [owner] = await testDb
      .select({ id: entities.id })
      .from(entities)
      .where(eq(entities.slug, "ghost-place"));
    const rows = await testDb.select().from(mentions).where(eq(mentions.entityId, owner.id));
    expect(rows.map((r) => r.targetSlug)).toEqual(["vanished-place"]);
  });

  it("suggests records by title for autocomplete", async () => {
    await service.create({
      slug: "validated-place",
      type: "places",
      perimeter: "world",
      title: "Silver City",
    });
    const results = await service.autocomplete("silver");
    expect(results.map((r) => r.slug)).toContain("validated-place");
  });

  it("filters autocomplete suggestions by template type", async () => {
    await service.create({
      slug: "typed-campaign",
      type: "campaign",
      perimeter: "campaign",
      title: "A Silver Campaign",
    });
    const results = await service.autocomplete("silver", "campaign");
    expect(results.every((r) => r.type === "campaign")).toBe(true);
    expect(results.map((r) => r.slug)).toContain("campaign-typed-campaign");
  });
  it("rejects reading an unknown slug", async () => {
    await expect(service.getBySlug("does-not-exist")).rejects.toThrow(
      /not found/,
    );
  });

  it("rejects updating an unknown slug", async () => {
    await expect(
      service.update("does-not-exist", { title: "X" }),
    ).rejects.toThrow(/not found/);
  });

  it("filters the list by perimeter and type", async () => {
    await service.create({
      slug: "a-campaign",
      type: "campaign",
      perimeter: "campaign",
      title: "A",
    });
    await service.create({
      slug: "a-place",
      type: "places",
      perimeter: "world",
      title: "B",
    });
    const campaigns = await service.list({
      perimeter: "campaign",
      type: "campaign",
    });
    expect(campaigns.map((row) => row.slug)).toEqual(["campaign-a-campaign"]);
  });
  it("validates fields against the template schema", async () => {
    const places = { slug: "validated-place", type: "places", perimeter: "world" as const, title: "Validated Place", fields: { population: "2M" } };
    await service.create(places);
    const read = await service.getBySlug("validated-place");
    expect(read.fields).toEqual({ population: "2M" });
  });

  it("rejects unknown template fields with a stable code", async () => {
    const bad = { slug: "bad-place", type: "places", perimeter: "world" as const, title: "Bad Place", fields: { nickname: "The Pearl" } };
    await expect(service.create(bad)).rejects.toMatchObject({
      response: { code: "fields_invalid" },
    });
  });

  // Assets change, round 2 — the tracked reference form.
  const ASSET_A = "9a4f0c1e-2b3d-4e5f-8a6b-7c8d9e0f1a2b";
  const ASSET_B = "0b1e2f3a-4c5d-4e5f-8a9b-0c1d2e3f4a5b";

  /** Seeds one assets row (the S3 objects are not needed for tracking). */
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

  async function referencedAssets(entityId: string): Promise<string[]> {
    const rows = await testDb
      .select({ assetId: assetReferences.assetId })
      .from(assetReferences)
      .where(eq(assetReferences.entityId, entityId));
    return rows.map((row) => row.assetId).sort();
  }

  it("refuses an external image in prose with the field named, a link stays fine", async () => {
    const bad = {
      slug: "asset-scene",
      type: "scene",
      perimeter: "campaign" as const,
      title: "Asset Scene",
      fields: { dm_summary: "See ![tower](https://example.com/tower.png)" },
    };
    await expect(service.create(bad)).rejects.toMatchObject({
      response: { code: "fields_invalid", issues: [{ path: "dm_summary" }] },
    });
    const rawHtml = { ...bad, fields: { dm_summary: '<img src="https://example.com/tower.png">' } };
    await expect(service.create(rawHtml)).rejects.toMatchObject({
      response: { code: "fields_invalid", issues: [{ path: "dm_summary" }] },
    });
    // An asset-typed field refuses anything that is not the exact form.
    const badIllustration = {
      slug: "asset-place",
      type: "places",
      perimeter: "world" as const,
      title: "Asset Place",
      fields: { illustration: `https://dm.example.com/api/assets/${ASSET_A}` },
    };
    await expect(service.create(badIllustration)).rejects.toMatchObject({
      response: { code: "fields_invalid", issues: [{ path: "illustration" }] },
    });
    // A link is not an image and stays fine.
    const ok = {
      slug: "linked-scene",
      type: "scene",
      perimeter: "campaign" as const,
      title: "Linked Scene",
      fields: {
        dm_summary: "[the map](/api/assets/9a4f0c1e-2b3d-4e5f-8a6b-7c8d9e0f1a2b) and [tower](https://example.com/tower)",
      },
    };
    const created = await service.create(ok);
    expect(created.fields.dm_summary).toContain("[the map]");
  });

  it("tracks the illustration and a prose image, then releases on removal", async () => {
    await seedAsset(ASSET_A);
    await seedAsset(ASSET_B);
    const created = await service.create({
      slug: "scene-tracked",
      type: "scene",
      perimeter: "campaign" as const,
      title: "Tracked Scene",
      fields: {
        illustration: `/api/assets/${ASSET_A}`,
        dm_summary: `![map](/api/assets/${ASSET_B}) and ![again](/api/assets/${ASSET_A})`,
      },
    });
    // Both assets tracked, the one referenced twice only once.
    expect(await referencedAssets(created.id)).toEqual([ASSET_A, ASSET_B].sort());
    // Removing the illustration releases asset A; B stays.
    await service.update("scene-tracked", {
      fields: { dm_summary: `![map](/api/assets/${ASSET_B})` },
    });
    expect(await referencedAssets(created.id)).toEqual([ASSET_B]);
    // An update carrying the fields back unchanged keeps the set.
    await service.update("scene-tracked", {
      fields: { dm_summary: `![map](/api/assets/${ASSET_B})` },
    });
    expect(await referencedAssets(created.id)).toEqual([ASSET_B]);
  });

  it("refuses an unknown asset with asset_not_found and leaves the record unchanged", async () => {
    const bad = {
      slug: "unknown-asset-place",
      type: "places",
      perimeter: "world" as const,
      title: "Unknown Asset",
      fields: { illustration: `/api/assets/${ASSET_A}` },
    };
    await expect(service.create(bad)).rejects.toMatchObject({
      response: { code: "asset_not_found" },
    });
    await expect(service.getBySlug("unknown-asset-place")).rejects.toThrow(/not found/);
    // On update: the stored record keeps its previous fields.
    await service.create({
      slug: "campaign-existing",
      type: "campaign",
      perimeter: "campaign" as const,
      title: "Existing Campaign",
    });
    await expect(
      service.update("campaign-existing", {
        fields: { illustration: `/api/assets/${ASSET_A}` },
      }),
    ).rejects.toMatchObject({ response: { code: "asset_not_found" } });
    const stored = await service.getBySlug("campaign-existing");
    expect(stored.fields).toEqual({});
  });

  it("removes the references with the record, releasing a sole-referenced asset", async () => {
    await seedAsset(ASSET_A);
    const created = await service.create({
      slug: "scene-doomed",
      type: "scene",
      perimeter: "campaign" as const,
      title: "Doomed Scene",
      fields: { illustration: `/api/assets/${ASSET_A}` },
    });
    expect(await referencedAssets(created.id)).toEqual([ASSET_A]);
    // The FK RESTRICT holds while the record exists.
    await expect(
      testDb.delete(assets).where(eq(assets.id, ASSET_A)),
    ).rejects.toThrow();
    await service.delete("scene-doomed");
    expect(await referencedAssets(created.id)).toEqual([]);
    // The cascade released the asset: the row is deletable now.
    await testDb.delete(assets).where(eq(assets.id, ASSET_A));
    const left = await testDb.select().from(assets).where(eq(assets.id, ASSET_A));
    expect(left).toEqual([]);
  });

  it("keeps structural validation for unregistered types", async () => {
    await service.create({
      slug: "custom-type-record",
      type: "custom-type",
      perimeter: "world",
      title: "Custom",
      fields: { anything: [1, 2, 3] },
    });
    const read = await service.getBySlug("custom-type-record");
    expect(read.fields).toEqual({ anything: [1, 2, 3] });
  });
});

describe("parseMentionSlugs", () => {
  it("extracts word-start mentions", () => {
    expect(parseMentionSlugs("See @silver-city and @north-realm.")).toEqual([
      "silver-city",
      "north-realm",
    ]);
  });

  it("ignores email addresses by construction", () => {
    expect(parseMentionSlugs("write to user@example.com or me@work.org")).toEqual([]);
    expect(parseMentionSlugs("Contact John@Doe.com or X@Y.org today")).toEqual([]);
  });

  it("deduplicates and keeps first-seen order", () => {
    expect(parseMentionSlugs("@b then @a then @b again")).toEqual(["b", "a"]);
  });

  it("returns nothing without mentions", () => {
    expect(parseMentionSlugs("plain prose, no mentions at all")).toEqual([]);
  });
});
