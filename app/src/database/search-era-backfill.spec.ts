import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildSearchVector, extractSearchableText } from "../search/search-index.js";
import { resetTables, testDb } from "../testing/test-db.js";

/**
 * Round-5 migration: the search vector now reads the `era` of the
 * calendar dates. CI proves the SQL file runs on a fresh database
 * (db:migrate step); this spec pins what it does to a record written
 * before the selection grew — the same lexemes and weights the write
 * path computes today.
 */
describe("0012_search_era_backfill migration", () => {
  beforeAll(resetTables);
  beforeEach(resetTables);

  /** The lexemes and weights of a vector as a sorted list — the
   * positions may differ with the text order, the content may not. */
  async function lexemesOf(vector: ReturnType<typeof sql>): Promise<string[]> {
    const rows = await testDb.execute<{ lexeme: string }>(
      sql`SELECT t.lexeme || ':' || array_to_string(t.weights, '') AS lexeme
          FROM unnest(${vector}) t ORDER BY t.lexeme`,
    );
    return rows.map((row) => row.lexeme);
  }

  async function storedLexemes(slug: string): Promise<string[]> {
    const rows = await testDb.execute<{ lexeme: string }>(
      sql`SELECT t.lexeme || ':' || array_to_string(t.weights, '') AS lexeme
          FROM entities, unnest(entities.search_vector) t
          WHERE entities.slug = ${slug} ORDER BY t.lexeme`,
    );
    return rows.map((row) => row.lexeme);
  }

  it("gives a record written before it the vector of the current selection", async () => {
    const title = "Fondation de la cité";
    const fields = {
      public_description: "Un règne ancien.",
      start: { era: "Age of Wolves", year: 342 },
    };
    // The row as the write path left it before `era` joined the selection.
    await testDb.execute(sql`
      INSERT INTO entities (slug, type, perimeter, title, fields, search_vector)
      VALUES ('fondation-de-la-cite', 'events', 'world', ${title}, ${JSON.stringify(fields)},
        setweight(to_tsvector('simple_unaccent', ${title}), 'A') ||
        setweight(to_tsvector('simple_unaccent', 'Un règne ancien.'), 'B'))
    `);
    expect(await storedLexemes("fondation-de-la-cite")).not.toContain("wolves:B");

    const migrationSql = readFileSync(
      join(process.cwd(), "drizzle", "0012_search_era_backfill.sql"),
      "utf8",
    );
    for (const statement of migrationSql.split("--> statement-breakpoint")) {
      if (statement.trim().length > 0) {
        await testDb.execute(sql.raw(statement));
      }
    }

    expect(await storedLexemes("fondation-de-la-cite")).toContain("wolves:B");
    const current = await lexemesOf(buildSearchVector(title, extractSearchableText(fields)));
    expect(await storedLexemes("fondation-de-la-cite")).toEqual(current);
  });
});
