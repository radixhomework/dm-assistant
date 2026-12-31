import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { proseFieldKeys } from "@dm/schemas";
import { buildSearchVector, extractSearchableText } from "../search/search-index.js";
import { resetTables, testDb } from "../testing/test-db.js";

/**
 * Hierarchy slug prefix migration (DM issue #28): the slug of a campaign,
 * a chapter and a scene now starts with its type. CI proves the SQL file
 * runs on a fresh database (the migrations run at startup); this spec
 * pins what it does to records written before the rule — the slugs, and
 * the mentions that must follow them (the mention table, the prose of the
 * mentioning records, the fields of the pending proposals).
 */
const MIGRATION = "0018_hierarchy_slug_prefix.sql";

function migrationStatements(): string[] {
  const content = readFileSync(join(process.cwd(), "drizzle", MIGRATION), "utf8");
  return content
    .split("--> statement-breakpoint")
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0);
}

async function runMigration(): Promise<void> {
  for (const statement of migrationStatements()) {
    await testDb.execute(sql.raw(statement));
  }
}

/** A row as the write path left it before the prefix rule. */
async function seedRecord(row: {
  slug: string;
  type: string;
  perimeter?: "world" | "campaign";
  fields?: Record<string, unknown>;
  updatedAt?: Date;
}): Promise<void> {
  await testDb.execute(sql`
    INSERT INTO entities (slug, type, perimeter, title, fields, search_vector, updated_at)
    VALUES (${row.slug}, ${row.type}, ${row.perimeter ?? "world"}, ${row.slug},
      ${JSON.stringify(row.fields ?? {})},
      setweight(to_tsvector('simple_unaccent', ${row.slug}), 'A'),
      ${(row.updatedAt ?? new Date()).toISOString()})
  `);
}

async function slugOf(slugOrId: string): Promise<{ slug: string; fields: unknown; updatedAt: Date }> {
  const rows = await testDb.execute<{ slug: string; fields: unknown; updated_at: Date }>(
    sql`SELECT slug, fields, updated_at FROM entities WHERE slug = ${slugOrId}`,
  );
  const row = rows[0];
  if (!row) throw new Error(`no record ${slugOrId}`);
  return { slug: row.slug, fields: row.fields, updatedAt: row.updated_at };
}

async function mentionTargets(): Promise<string[]> {
  const rows = await testDb.execute<{ target: string }>(
    sql`SELECT target_slug AS target FROM mentions ORDER BY target_slug`,
  );
  return rows.map((row) => row.target);
}

async function storedLexemes(slug: string): Promise<string[]> {
  const rows = await testDb.execute<{ lexeme: string }>(
    sql`SELECT t.lexeme || ':' || array_to_string(t.weights, '') AS lexeme
        FROM entities, unnest(entities.search_vector) t
        WHERE entities.slug = ${slug} ORDER BY t.lexeme`,
  );
  return rows.map((row) => row.lexeme);
}

function lexemesOf(vector: ReturnType<typeof sql>): Promise<string[]> {
  return testDb
    .execute<{ lexeme: string }>(
      sql`SELECT t.lexeme || ':' || array_to_string(t.weights, '') AS lexeme
          FROM unnest(${vector}) t ORDER BY t.lexeme`,
    )
    .then((rows) => rows.map((row) => row.lexeme));
}

describe("0018_hierarchy_slug_prefix migration", () => {
  beforeAll(resetTables);
  beforeEach(resetTables);

  it("prefixes the slugs of the three hierarchy types and leaves the others", async () => {
    await seedRecord({ slug: "la-chute", type: "campaign", perimeter: "campaign" });
    await seedRecord({ slug: "chapitre-1", type: "chapter", perimeter: "campaign" });
    await seedRecord({ slug: "la-scene", type: "scene", perimeter: "campaign" });
    // Already under the rule: untouched.
    await seedRecord({ slug: "scene-deja", type: "scene", perimeter: "campaign" });
    await seedRecord({ slug: "la-chute-ville", type: "places" });

    await runMigration();

    expect((await slugOf("campaign-la-chute")).slug).toBe("campaign-la-chute");
    expect((await slugOf("chapter-chapitre-1")).slug).toBe("chapter-chapitre-1");
    expect((await slugOf("scene-la-scene")).slug).toBe("scene-la-scene");
    await expect(slugOf("scene-deja")).resolves.toMatchObject({ slug: "scene-deja" });
    await expect(slugOf("la-chute-ville")).resolves.toMatchObject({ slug: "la-chute-ville" });
  });

  it("carries the mentions along: the table, the prose, the pending proposals", async () => {
    const before = new Date("2026-01-01T00:00:00Z");
    await seedRecord({ slug: "la-scene", type: "scene", perimeter: "campaign" });
    await seedRecord({ slug: "campagne", type: "campaign", perimeter: "campaign" });
    // A world record mentioning the scene twice, an email that merely
    // contains the slug, a longer slug that starts like it, and a key
    // outside the prose list — only the real mentions follow.
    await seedRecord({
      slug: "chronique",
      type: "events",
      fields: {
        public_description: "See @la-scene, then @la-scene. Mail user@la-scene.eu and @la-scene-2.",
        private_description: "The @campagne opens.",
        pitch: "The pitch is prose: @la-scene follows.",
        trade: "Not a prose key: @la-scene stays.",
      },
      updatedAt: before,
    });
    // A record mentioning itself.
    await seedRecord({
      slug: "campagne-2",
      type: "campaign",
      perimeter: "campaign",
      fields: { dm_summary: "Runs @campagne-2 and @la-scene." },
      updatedAt: before,
    });
    await testDb.execute(sql`
      INSERT INTO mentions (entity_id, target_slug)
      SELECT e.id, 'la-scene' FROM entities e WHERE e.slug = 'chronique'
    `);
    await testDb.execute(sql`
      INSERT INTO proposals (entity_id, content, justification, status)
      SELECT e.id, ${JSON.stringify({ fields: { dm_summary: "See @la-scene." } })}, 'why', 'proposed'
      FROM entities e WHERE e.slug = 'chronique'
    `);
    await testDb.execute(sql`
      INSERT INTO proposals (entity_id, content, justification, status)
      SELECT e.id, ${JSON.stringify({ fields: { dm_summary: "Decided: @la-scene." } })}, 'why', 'rejected'
      FROM entities e WHERE e.slug = 'chronique'
    `);

    await runMigration();

    const chronique = await slugOf("chronique");
    expect(chronique.fields).toMatchObject({
      public_description: "See @scene-la-scene, then @scene-la-scene. Mail user@la-scene.eu and @la-scene-2.",
      private_description: "The @campaign-campagne opens.",
      pitch: "The pitch is prose: @scene-la-scene follows.",
      trade: "Not a prose key: @la-scene stays.",
    });
    // The DM did not edit the record: only the mention text moved.
    expect(new Date(chronique.updatedAt).getTime()).toBe(before.getTime());
    // A record mentioning itself follows too.
    const selfMentioning = await slugOf("campaign-campagne-2");
    expect(selfMentioning.fields).toMatchObject({ dm_summary: "Runs @campaign-campagne-2 and @scene-la-scene." });
    // The mention table.
    expect(await mentionTargets()).toEqual(["scene-la-scene"]);
    // The pending proposal follows; the decided one is history, it stays.
    const proposals = await testDb.execute<{ status: string; fields: { dm_summary?: string } }>(
      sql`SELECT status, content->'fields' AS fields FROM proposals ORDER BY status`,
    );
    expect(proposals).toEqual([
      { status: "proposed", fields: { dm_summary: "See @scene-la-scene." } },
      { status: "rejected", fields: { dm_summary: "Decided: @la-scene." } },
    ]);
    // The search vector reads the prose: it follows the rewrite.
    const current = await lexemesOf(
      buildSearchVector("chronique", extractSearchableText(chronique.fields as Record<string, unknown>)),
    );
    expect(await storedLexemes("chronique")).toEqual(current);
  });

  it("disambiguates a prefixed slug another record already holds", async () => {
    // A Lore record may carry the prefixed form; the chapter takes -2.
    await seedRecord({ slug: "chapter-chapitre-deux", type: "places" });
    await seedRecord({ slug: "chapitre-deux", type: "chapter", perimeter: "campaign" });
    await seedRecord({ slug: "chapter-chapitre-deux-2", type: "events" });
    await seedRecord({ slug: "chapitre-trois", type: "chapter", perimeter: "campaign" });

    await runMigration();

    await expect(slugOf("chapter-chapitre-deux")).resolves.toMatchObject({ slug: "chapter-chapitre-deux" });
    await expect(slugOf("chapter-chapitre-deux-2")).resolves.toMatchObject({ slug: "chapter-chapitre-deux-2" });
    await expect(slugOf("chapter-chapitre-deux-3")).resolves.toMatchObject({ slug: "chapter-chapitre-deux-3" });
    expect((await slugOf("chapter-chapitre-trois")).slug).toBe("chapter-chapitre-trois");
  });

  it("runs twice without moving anything", async () => {
    await seedRecord({ slug: "la-scene", type: "scene", perimeter: "campaign" });
    await seedRecord({ slug: "chronique", type: "events", fields: { pitch: "@la-scene" } });
    await runMigration();
    await runMigration();
    expect((await slugOf("scene-la-scene")).slug).toBe("scene-la-scene");
    await expect(slugOf("chronique")).resolves.toMatchObject({ fields: { pitch: "@scene-la-scene" } });
  });

  it("reads the prose keys the application writes", () => {
    // The key list of the migration mirrors proseFieldKeys (the prose the
    // write path scans for mentions) — drift here would leave mentions
    // behind in a prose key the migration forgot.
    const content = readFileSync(join(process.cwd(), "drizzle", MIGRATION), "utf8");
    // The type list of the loop (`campaign`, `chapter`, `scene`) is not
    // a prose list.
    const lists = [...content.matchAll(/IN \('([a-z_', ]+)'\)/g)]
      .map(([, keys]) => keys.split(", ").map((key) => key.replaceAll("'", "")).sort())
      .filter((keys) => keys.includes("public_description"));
    const expected = [...proseFieldKeys].sort();
    expect(lists.length).toBeGreaterThan(0);
    for (const list of lists) expect(list).toEqual(expected);
  });
});
