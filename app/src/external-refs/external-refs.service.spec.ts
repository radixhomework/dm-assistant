import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { resetTables, testDb } from "../testing/test-db.js";
import { ExternalRefsService } from "./external-refs.service.js";

describe("ExternalRefsService (database)", () => {
  // refsForRecord resolves the record's title through the entities
  // service — a stub keeps the spec focused on the matching logic;
  // refsForTitle carries the real database behavior.
  const entities = {
    getBySlug: async (slug: string) => {
      const [row] = await testDb.execute<{ title: string }>(
        sql`SELECT title FROM entities WHERE slug = ${slug}`,
      );
      if (!row) throw new Error(`record '${slug}' not found`);
      return row;
    },
  };
  const refs = new ExternalRefsService(
    testDb,
    entities as unknown as ConstructorParameters<typeof ExternalRefsService>[1],
  );

  beforeAll(resetTables);
  beforeEach(resetTables);
  // Specs share the database sequentially: leave the migration-seeded
  // state behind for the specs running after this file.
  afterAll(resetTables);

  async function seedSource(name: string, urlTemplate?: string, enabled = true) {
    return refs.createSource({ name, ...(urlTemplate ? { urlTemplate } : {}) })
      .then(async (created) => {
        if (!enabled) await refs.updateSource(created.id, { enabled: false });
        return created;
      });
  }

  const goblinUrl = "https://aidedd.org/dnd/monstres.php?cle=goblin";

  describe("sources registry", () => {
    it("creates a source with its URL template and lists alphabetically", async () => {
      await seedSource("5e.tools");
      const aidedd = await seedSource("aidedd.org", "https://aidedd.org/dnd/monstres.php?cle={name}");
      const listed = await refs.listSources();
      expect(listed.map((source) => source.name)).toEqual(["5e.tools", "aidedd.org"]);
      expect(listed[1]).toMatchObject({
        id: aidedd.id,
        urlTemplate: "https://aidedd.org/dnd/monstres.php?cle={name}",
        enabled: true,
      });
    });

    it("refuses a duplicate source name on create and on rename", async () => {
      await seedSource("aidedd.org");
      await expect(refs.createSource({ name: "aidedd.org" })).rejects.toMatchObject({
        response: { code: "external_source_name_taken" },
      });
      const other = await seedSource("5e.tools");
      await expect(refs.updateSource(other.id, { name: "aidedd.org" })).rejects.toMatchObject({
        response: { code: "external_source_name_taken" },
      });
    });

    it("updates the template and toggles enabled without deleting entries", async () => {
      const aidedd = await seedSource("aidedd.org");
      const updated = await refs.updateSource(aidedd.id, {
        urlTemplate: "https://aidedd.org/dnd/sorts.php?cle={name}",
        enabled: false,
      });
      expect(updated).toMatchObject({ enabled: false, urlTemplate: "https://aidedd.org/dnd/sorts.php?cle={name}" });
    });

    it("treats an empty source patch as a read, not a failed write", async () => {
      const created = await seedSource("aidedd.org", "https://aidedd.org/dnd/{name}");
      expect(await refs.updateSource(created.id, {})).toEqual(created);
      await expect(
        refs.updateSource("00000000-0000-4000-8000-0000000000ff", {}),
      ).rejects.toMatchObject({ status: 404 });
    });

    it("refuses an update on a missing source", async () => {
      await expect(
        refs.updateSource("00000000-0000-4000-8000-0000000000ff", { enabled: false }),
      ).rejects.toMatchObject({ status: 404 });
    });
  });

  describe("entries catalogue", () => {
    it("creates, edits and deletes an entry, kind normalized by the schema", async () => {
      const aidedd = await seedSource("aidedd.org");
      const created = await refs.createEntry({
        sourceId: aidedd.id,
        kind: "  Monster  ",
        name: "Goblin",
        url: goblinUrl,
      });
      expect(created).toMatchObject({
        sourceId: aidedd.id,
        sourceName: "aidedd.org",
        kind: "monster",
        name: "Goblin",
        url: goblinUrl,
      });
      const updated = await refs.updateEntry(created.id, { url: "https://aidedd.org/dnd/monstres.php?cle=gobelin" });
      expect(updated.url).toBe("https://aidedd.org/dnd/monstres.php?cle=gobelin");
      await refs.deleteEntry(created.id);
      await expect(refs.updateEntry(created.id, { url: goblinUrl })).rejects.toMatchObject({
        status: 404,
      });
    });

    it("treats an empty entry patch as a read, not a failed write", async () => {
      const aidedd = await seedSource("aidedd.org");
      const created = await refs.createEntry({
        sourceId: aidedd.id,
        kind: "monster",
        name: "Goblin",
        url: goblinUrl,
      });
      expect(await refs.updateEntry(created.id, {})).toEqual(created);
      await expect(
        refs.updateEntry("00000000-0000-4000-8000-0000000000ff", {}),
      ).rejects.toMatchObject({ status: 404 });
    });

    it("matches name fragments literally, never as ILIKE wildcards", async () => {
      const tools = await seedSource("5e.tools");
      await refs.createEntry({ sourceId: tools.id, kind: "monster", name: "Goblin", url: goblinUrl });
      await refs.createEntry({ sourceId: tools.id, kind: "monster", name: "a_b", url: "https://5e.tools/x" });
      // `_` and `%` are pattern operators: unescaped, either would
      // match every entry (round-4 review). Escaped, `_` finds only the
      // name carrying a literal underscore, and `%` finds nothing.
      expect((await refs.listEntries({ name: "_" })).map((entry) => entry.name)).toEqual(["a_b"]);
      expect(await refs.listEntries({ name: "%" })).toEqual([]);
      expect((await refs.listEntries({ name: "a_b" })).map((entry) => entry.name)).toEqual(["a_b"]);
      expect(await refs.listEntries({ name: "gob" })).toHaveLength(1);
    });

    it("refuses an entry under a missing source", async () => {
      await expect(
        refs.createEntry({
          sourceId: "00000000-0000-4000-8000-0000000000ff",
          kind: "monster",
          name: "Goblin",
          url: goblinUrl,
        }),
      ).rejects.toMatchObject({ status: 404 });
    });

    it("groups by source, then kind, then name — and excludes disabled sources", async () => {
      const aidedd = await seedSource("aidedd.org");
      const tools = await seedSource("5e.tools");
      const dead = await seedSource("retired.example", undefined, false);
      await refs.createEntry({ sourceId: tools.id, kind: "spell", name: "Fireball", url: "https://5e.tools/spells.html#fireball" });
      await refs.createEntry({ sourceId: tools.id, kind: "monster", name: "Zombie", url: "https://5e.tools/bestiary.html#zombie" });
      await refs.createEntry({ sourceId: aidedd.id, kind: "monster", name: "Goblin", url: goblinUrl });
      await refs.createEntry({ sourceId: aidedd.id, kind: "monster", name: "Orc", url: "https://aidedd.org/dnd/monstres.php?cle=orc" });
      await refs.createEntry({ sourceId: dead.id, kind: "monster", name: "Ghost", url: "https://retired.example/ghost" });

      const listed = await refs.listEntries({});
      expect(listed.map((entry) => `${entry.sourceName}:${entry.kind}:${entry.name}`)).toEqual([
        "5e.tools:monster:Zombie",
        "5e.tools:spell:Fireball",
        "aidedd.org:monster:Goblin",
        "aidedd.org:monster:Orc",
      ]);
    });

    it("filters by source, by kind (normalized) and by an accent-insensitive name fragment", async () => {
      const aidedd = await seedSource("aidedd.org");
      const tools = await seedSource("5e.tools");
      await refs.createEntry({ sourceId: aidedd.id, kind: "monster", name: "Épée courte", url: goblinUrl });
      await refs.createEntry({ sourceId: tools.id, kind: "monster", name: "Épée longue", url: "https://5e.tools/bestiary.html#longsword" });
      await refs.createEntry({ sourceId: aidedd.id, kind: "spell", name: "Épée flamboyante", url: "https://aidedd.org/dnd/sorts.php?cle=flame" });

      const bySource = await refs.listEntries({ sourceId: tools.id });
      expect(bySource).toHaveLength(1);
      expect(bySource[0].name).toBe("Épée longue");

      const byKind = await refs.listEntries({ kind: "MONSTER " });
      expect(byKind).toHaveLength(2);

      const byFragment = await refs.listEntries({ name: "epee courte" });
      expect(byFragment).toHaveLength(1);
      expect(byFragment[0].name).toBe("Épée courte");

      const combined = await refs.listEntries({ sourceId: aidedd.id, kind: "monster", name: "courte" });
      expect(combined).toHaveLength(1);
    });
  });

  describe("badge matching (refsForTitle)", () => {
    it("matches case- and accent-insensitively, exactly", async () => {
      const aidedd = await seedSource("aidedd.org");
      const tools = await seedSource("5e.tools");
      await refs.createEntry({ sourceId: aidedd.id, kind: "monster", name: "Goblin", url: goblinUrl });
      await refs.createEntry({ sourceId: tools.id, kind: "item", name: "Epee courte", url: "https://5e.tools/items.html#shortsword" });

      const goblins = await refs.refsForTitle("GOBLIN");
      expect(goblins.map((entry) => entry.sourceName)).toEqual(["aidedd.org"]);

      const epees = await refs.refsForTitle("Épée Courte");
      expect(epees.map((entry) => entry.sourceName)).toEqual(["5e.tools"]);

      expect(await refs.refsForTitle("Gobelin")).toEqual([]);
      // The match is exact — no substring or token match.
      expect(await refs.refsForTitle("Goblin chef")).toEqual([]);
    });

    it("excludes the entries of disabled sources", async () => {
      const dead = await seedSource("retired.example", undefined, false);
      await refs.createEntry({ sourceId: dead.id, kind: "monster", name: "Goblin", url: "https://retired.example/goblin" });
      expect(await refs.refsForTitle("Goblin")).toEqual([]);
      await refs.updateSource(dead.id, { enabled: true });
      expect(await refs.refsForTitle("Goblin")).toHaveLength(1);
    });

    it("resolves the record's title through the entities service", async () => {
      const aidedd = await seedSource("aidedd.org");
      await refs.createEntry({ sourceId: aidedd.id, kind: "monster", name: "Blinded", url: goblinUrl });
      await testDb.execute(
        sql`INSERT INTO entities (slug, type, perimeter, title) VALUES ('blinded', 'conditions', 'world', 'Blinded')`,
      );
      const matched = await refs.refsForRecord("blinded");
      expect(matched).toHaveLength(1);
      expect(matched[0].name).toBe("Blinded");
    });
  });

  describe("source-scoped purge", () => {
    it("previews the source's entries and confirms a transactional removal", async () => {
      const tools = await seedSource("5e.tools");
      const goblin = await refs.createEntry({ sourceId: tools.id, kind: "monster", name: "Goblin", url: "https://5e.tools/bestiary.html#goblin" });
      const orc = await refs.createEntry({ sourceId: tools.id, kind: "monster", name: "Orc", url: "https://5e.tools/bestiary.html#orc" });
      await refs.createEntry({ sourceId: tools.id, kind: "spell", name: "Fireball", url: "https://5e.tools/spells.html#fireball" });

      const preview = await refs.purgePreview(tools.id);
      // The preview orders kind → name, matching the grouped display.
      expect(preview.map((entry) => entry.name)).toEqual(["Goblin", "Orc", "Fireball"]);

      const report = await refs.purgeConfirm(tools.id, [goblin.id, orc.id]);
      expect(report).toEqual({
        deleted: 2,
        removed: [
          { kind: "monster", name: "Goblin" },
          { kind: "monster", name: "Orc" },
        ],
      });
      const left = await refs.listEntries({ sourceId: tools.id });
      expect(left.map((entry) => entry.name)).toEqual(["Fireball"]);
    });

    it("never touches another source's entries", async () => {
      const tools = await seedSource("5e.tools");
      const aidedd = await seedSource("aidedd.org");
      const goblin = await refs.createEntry({ sourceId: tools.id, kind: "monster", name: "Goblin", url: "https://5e.tools/bestiary.html#goblin" });
      const orc = await refs.createEntry({ sourceId: aidedd.id, kind: "monster", name: "Orc", url: "https://aidedd.org/dnd/monstres.php?cle=orc" });

      const report = await refs.purgeConfirm(tools.id, [goblin.id, orc.id]);
      // The aidedd.org id was in the accepted set but belongs to another
      // source — untouched.
      expect(report.deleted).toBe(1);
      expect(report.removed).toEqual([{ kind: "monster", name: "Goblin" }]);
      expect(await refs.listEntries({ sourceId: aidedd.id })).toHaveLength(1);
    });

    it("reports an empty removal for ids that vanished between preview and confirm", async () => {
      const tools = await seedSource("5e.tools");
      await expect(
        refs.purgeConfirm(tools.id, ["00000000-0000-4000-8000-0000000000ff"]),
      ).resolves.toEqual({ deleted: 0, removed: [] });
      // Nothing accepted: nothing requested, nothing reported.
      await expect(refs.purgeConfirm(tools.id, [])).resolves.toEqual({
        deleted: 0,
        removed: [],
      });
    });

    it("refuses the purge for a missing source", async () => {
      await expect(
        refs.purgePreview("00000000-0000-4000-8000-0000000000ff"),
      ).rejects.toMatchObject({ status: 404 });
    });
  });

  describe("bulk import", () => {
    const file = (entries: unknown[]): Buffer =>
      Buffer.from(JSON.stringify(entries), "utf8");

    it("creates the new entries and reports each creation", async () => {
      const tools = await seedSource("5e.tools");
      const report = await refs.importEntries(
        tools.id,
        file([
          { kind: "Monster", name: "Goblin", url: "https://5e.tools/bestiary.html#goblin" },
          { kind: "spell", name: "Fireball", url: "https://5e.tools/spells.html#fireball" },
        ]),
      );
      expect(report.created.map((entry) => entry.name).sort()).toEqual(["Fireball", "Goblin"]);
      expect(report.updated).toEqual([]);
      expect(report.skipped).toEqual([]);
      const created = await refs.listEntries({ sourceId: tools.id });
      // The kind normalizes through the import schema too.
      expect(created.map((entry) => entry.kind).sort()).toEqual(["monster", "spell"]);
    });

    it("updates same-kind same-name entries, creates the others, never deletes", async () => {
      const tools = await seedSource("5e.tools");
      await refs.createEntry({ sourceId: tools.id, kind: "monster", name: "Goblin", url: "https://old.example/goblin" });
      await refs.createEntry({ sourceId: tools.id, kind: "monster", name: "Orc", url: "https://old.example/orc" });
      const report = await refs.importEntries(
        tools.id,
        file([{ kind: "monster", name: "Goblin", url: "https://5e.tools/bestiary.html#goblin" }]),
      );
      expect(report.created).toEqual([]);
      expect(report.updated).toEqual([
        { kind: "monster", name: "Goblin", url: "https://5e.tools/bestiary.html#goblin" },
      ]);
      const listed = await refs.listEntries({ sourceId: tools.id });
      // Nothing deleted — Orc stays; Goblin's URL was replaced.
      expect(listed.map((entry) => entry.name).sort()).toEqual(["Goblin", "Orc"]);
      expect(listed.find((entry) => entry.name === "Goblin")?.url).toBe(
        "https://5e.tools/bestiary.html#goblin",
      );
    });

    it("skips invalid elements with a reason and keeps the run going", async () => {
      const tools = await seedSource("5e.tools");
      const report = await refs.importEntries(
        tools.id,
        file([
          { kind: "monster", name: "Goblin", url: "javascript:alert(1)" },
          { kind: "  ", name: "No kind", url: "https://5e.tools/x" },
          { kind: "spell", name: "Fireball", url: "https://5e.tools/spells.html#fireball" },
        ]),
      );
      expect(report.created).toHaveLength(1);
      expect(report.skipped.map((skip) => skip.name).sort()).toEqual(["Goblin", "No kind"]);
      expect(await refs.listEntries({ sourceId: tools.id })).toHaveLength(1);
    });

    it("refuses a file that is not a bare JSON array of entries", async () => {
      const tools = await seedSource("5e.tools");
      for (const bad of [
        Buffer.from("{ not json", "utf8"),
        file({ results: [] }),
        file("nope"),
      ]) {
        await expect(refs.importEntries(tools.id, bad)).rejects.toMatchObject({
          response: { code: "import_invalid_payload" },
        });
      }
    });

    it("refuses an import targeted at a missing source", async () => {
      await expect(
        refs.importEntries("00000000-0000-4000-8000-0000000000ff", file([])),
      ).rejects.toMatchObject({ status: 404 });
    });

    it("updates the same-kind same-name entry even across a kind normalization", async () => {
      const tools = await seedSource("5e.tools");
      await refs.createEntry({ sourceId: tools.id, kind: "monster", name: "Goblin", url: "https://old.example/goblin" });
      const report = await refs.importEntries(
        tools.id,
        file([{ kind: "Monster", name: "Goblin", url: "https://5e.tools/bestiary.html#goblin" }]),
      );
      expect(report.updated).toHaveLength(1);
      expect(report.created).toEqual([]);
    });

    it("lets the last occurrence of a repeated key win, like a sequential write", async () => {
      const tools = await seedSource("5e.tools");
      await refs.createEntry({
        sourceId: tools.id,
        kind: "spell",
        name: "Fireball",
        url: "https://old.example/fireball",
      });
      const report = await refs.importEntries(
        tools.id,
        file([
          { kind: "monster", name: "Goblin", url: "https://5e.tools/goblin-v1" },
          { kind: "monster", name: "Goblin", url: "https://5e.tools/goblin-v2" },
          { kind: "spell", name: "Fireball", url: "https://5e.tools/fireball-v1" },
          // A kind differing only by case lands on the same key.
          { kind: "Spell", name: "Fireball", url: "https://5e.tools/fireball-v2" },
        ]),
      );
      expect(report.created).toHaveLength(1);
      expect(report.updated.map((entry) => entry.url)).toEqual([
        "https://5e.tools/goblin-v2",
        "https://5e.tools/fireball-v1",
        "https://5e.tools/fireball-v2",
      ]);
      const listed = await refs.listEntries({ sourceId: tools.id });
      expect(listed.find((entry) => entry.name === "Goblin")?.url).toBe(
        "https://5e.tools/goblin-v2",
      );
      expect(listed.find((entry) => entry.name === "Fireball")?.url).toBe(
        "https://5e.tools/fireball-v2",
      );
    });

    it("carries names with quotes, backslashes and commas verbatim", async () => {
      const tools = await seedSource("5e.tools");
      const names = ['Sac "x" \\ y', "Épée, courte", "{accolade}", "a%_b"];
      const first = names.map((name, index) => ({
        kind: "item",
        name,
        url: `https://5e.tools/v1/${index}`,
      }));
      expect((await refs.importEntries(tools.id, file(first))).created).toHaveLength(names.length);
      const created = await refs.listEntries({ sourceId: tools.id });
      expect(created.map((entry) => entry.name).sort()).toEqual([...names].sort());
      // Re-importing the same file updates every row through the same
      // array parameters.
      const second = names.map((name, index) => ({
        kind: "item",
        name,
        url: `https://5e.tools/v2/${index}`,
      }));
      const again = await refs.importEntries(tools.id, file(second));
      expect(again.created).toEqual([]);
      expect(again.updated).toHaveLength(names.length);
      const updated = await refs.listEntries({ sourceId: tools.id });
      expect(updated.map((entry) => entry.name).sort()).toEqual([...names].sort());
      expect(updated.every((entry) => entry.url.includes("/v2/"))).toBe(true);
    });
  });
});
