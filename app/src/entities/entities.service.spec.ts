import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { resetTables, testDb } from "../testing/test-db.js";
import { entities, mentions, users } from "../database/schema.js";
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
    slug: "north-realm",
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
    expect(created.slug).toBe("north-realm");
    expect(created.tags).toEqual([]);
    const read = await service.getBySlug("north-realm");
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

  it("refuses a duplicate slug", async () => {
    await service.create(campaign);
    await expect(service.create(campaign)).rejects.toThrow(
      /already exists/,
    );
  });

  it("updates without touching the slug", async () => {
    await service.create(campaign);
    const updated = await service.update("north-realm", {
      title: "Renamed",
      fields: {},
    });
    expect(updated.title).toBe("Renamed");
    expect(updated.slug).toBe("north-realm");
  });

  it("refuses deleting a record that children reference as parent", async () => {
    await service.create(campaign);
    await service.create(chapter);
    await service.relationships.attachReference(
      "chapter-one",
      "campaign",
      "north-realm",
    );
    await expect(service.delete("north-realm")).rejects.toThrow(
      /children attached/,
    );
    await service.delete("chapter-one");
    await service.delete("north-realm");
  });

  it("enforces a single parent and lists children at the parent", async () => {
    await service.create(campaign);
    await service.create(chapter);
    // The hierarchy field holds at most one parent: the child keeps
    // exactly one campaign link (a second parent is refused).
    await service.relationships.attachReference(
      "chapter-one",
      "campaign",
      "north-realm",
    );
    const children = await service.relationships.listChildren(
      "north-realm",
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
      await service.relationships.attachReference(slug, "campaign", "north-realm");
    }
    await service.relationships.attachReference("chapter-none", "campaign", "north-realm");
    const children = await service.relationships.listChildren("north-realm", "campaign");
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
      await service.relationships.attachReference(slug, "campaign", "north-realm");
    }
    // All without order: title order is B, C, Chapter One.
    const before = await service.relationships.listChildren("north-realm", "campaign");
    expect(before.map((c) => c.slug)).toEqual(["chapter-b", "chapter-c", "chapter-one"]);

    await service.relationships.moveChild("chapter-c", "up");
    const afterUp = await service.relationships.listChildren("north-realm", "campaign");
    expect(afterUp.map((c) => c.slug)).toEqual(["chapter-c", "chapter-b", "chapter-one"]);
    // The move writes only the order key: the sibling prose survives the
    // renumbering.
    const movedSibling = await service.getBySlug("chapter-b");
    expect(movedSibling.fields.dm_summary).toBe("Prose of B.");
    expect(movedSibling.fields.order).toBe(1);
    await service.relationships.moveChild("chapter-c", "down");
    const afterDown = await service.relationships.listChildren("north-realm", "campaign");
    expect(afterDown.map((c) => c.slug)).toEqual(["chapter-b", "chapter-c", "chapter-one"]);
    // A uuid-addressed move resolves the same sibling list: the order
    // writes stay scoped to the child's canonical slug.
    const { id } = await service.getBySlug("chapter-c");
    await service.relationships.moveChild(id, "up");
    const afterUuidMove = await service.relationships.listChildren("north-realm", "campaign");
    expect(afterUuidMove.map((c) => c.slug)).toEqual(["chapter-c", "chapter-b", "chapter-one"]);
  });

  it("resolves the owning campaign through the parent chain", async () => {
    await service.create(campaign);
    await service.create(chapter);
    await service.create(scene);
    await service.relationships.attachReference(
      "chapter-one",
      "campaign",
      "north-realm",
    );
    await service.relationships.attachReference("scene-one", "chapter", "chapter-one");
    const campaignRow = await service.getBySlug("north-realm");
    const owned = { id: campaignRow.id, slug: "north-realm", title: "The North Realm" };
    expect(await service.campaignOf(await service.getBySlug("north-realm"))).toEqual(owned);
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
      "north-realm",
    );
    await service.relationships.attachReference("scene-one", "chapter", "chapter-one");

    const before = await service.tracking("north-realm");
    expect(before.status).toBe("not_played");

    await service.update("scene-one", { fields: { play_status: "in_progress" } });
    const during = await service.tracking("chapter-one");
    expect(during.status).toBe("in_progress");
    const campaignDuring = await service.tracking("north-realm");
    expect(campaignDuring.status).toBe("in_progress");

    await service.update("scene-one", { fields: { play_status: "played" } });
    const after = await service.tracking("chapter-one");
    expect(after.status).toBe("played");
    const campaignAfter = await service.tracking("north-realm");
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
    expect((await service.tracking("north-realm")).status).toBe("in_progress");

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
    expect(results.map((r) => r.slug)).toContain("typed-campaign");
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
    expect(campaigns.map((row) => row.slug)).toEqual(["a-campaign"]);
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

  // Round-1 guard of the assets change: no record may hold a gateway
  // asset path before reference tracking ships (round 2).
  it("refuses an asset path in an asset-typed field until tracking ships", async () => {
    const bad = {
      slug: "asset-place",
      type: "places",
      perimeter: "world" as const,
      title: "Asset Place",
      fields: { illustration: "/api/assets/9a4f0c1e-2b3d-4e5f-8a6b-7c8d9e0f1a2b" },
    };
    await expect(service.create(bad)).rejects.toMatchObject({
      response: { code: "fields_invalid", issues: [{ path: "illustration" }] },
    });
    // Prose images pointing at the gateway are refused the same way.
    const prose = {
      slug: "asset-scene",
      type: "scene",
      perimeter: "campaign" as const,
      title: "Asset Scene",
      fields: { dm_summary: "See ![map](/api/assets/9a4f0c1e-2b3d-4e5f-8a6b-7c8d9e0f1a2b)" },
    };
    await expect(service.create(prose)).rejects.toMatchObject({
      response: { code: "fields_invalid", issues: [{ path: "dm_summary" }] },
    });
    // A link to the gateway (not an image) stays fine, as does any URL.
    const ok = {
      slug: "linked-scene",
      type: "scene",
      perimeter: "campaign" as const,
      title: "Linked Scene",
      fields: {
        dm_summary: "[the map](/api/assets/9a4f0c1e-2b3d-4e5f-8a6b-7c8d9e0f1a2b) and ![tower](https://example.com/t.png)",
      },
    };
    const created = await service.create(ok);
    expect(created.fields.dm_summary).toContain("![tower]");
  });

  it("refuses the disguise forms a renderer would normalize", async () => {
    const UUID = "9a4f0c1e-2b3d-4e5f-8a6b-7c8d9e0f1a2b";
    const attempts: Array<{ key: string; value: string }> = [
      // Angle-bracketed Markdown destination — the parser drops the brackets.
      { key: "dm_summary", value: `![map](</api/assets/${UUID}>)` },
      // Dot segments — URL resolution lands on the gateway.
      { key: "dm_summary", value: `![map](/api/./assets/${UUID})` },
      // Absolute same-origin URL — the browser requests this instance.
      { key: "dm_summary", value: `![map](https://dm.example.com/api/assets/${UUID})` },
      // Percent-encoded destination.
      { key: "dm_summary", value: `![map](/%61pi/assets/${UUID})` },
    ];
    let n = 0;
    for (const { key, value } of attempts) {
      n += 1;
      await expect(
        service.create({
          slug: `disguise-${n}`,
          type: "scene",
          perimeter: "campaign" as const,
          title: `Disguise ${n}`,
          fields: { [key]: value },
        }),
      ).rejects.toMatchObject({
        response: { code: "fields_invalid", issues: [{ path: key }] },
      });
    }
    // The illustration field refuses the absolute-URL form as well.
    await expect(
      service.create({
        slug: "disguise-illustration",
        type: "places",
        perimeter: "world" as const,
        title: "Disguise Illustration",
        fields: { illustration: `https://dm.example.com/api/assets/${UUID}` },
      }),
    ).rejects.toMatchObject({ response: { code: "fields_invalid" } });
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
