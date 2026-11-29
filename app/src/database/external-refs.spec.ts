import { sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { isUniqueViolation } from "./unique-violation.js";
import { resetTables, testDb } from "../testing/test-db.js";

/**
 * Round-4 migration of the external-references capability: the
 * `external_sources` registry (deep-link sites with an optional URL
 * template) and the `external_refs` entries. CI proves the SQL file
 * runs on a genuinely fresh database (db:migrate step); this spec pins
 * the migrated schema's contract — the ARCHITECTURE §5 shape, the
 * (source, kind, name) uniqueness the bulk import relies on and the
 * cascade that clears a source's entries — against the database
 * db:migrate produced (truncated between specs).
 */
describe("0011_external_refs migration", () => {
  beforeAll(resetTables);
  beforeEach(resetTables);

  async function seedSource(name = "aidedd.org"): Promise<string> {
    const [row] = await testDb.execute<{ id: string }>(
      sql`INSERT INTO external_sources (name, url_template) VALUES (${name}, ${"https://aidedd.org/dnd/monstres.php?cle={name}"}) RETURNING id`,
    );
    return row!.id;
  }

  it("creates the two tables with the ARCHITECTURE §5 shape", async () => {
    const columns = await testDb.execute<{ table_name: string; column_name: string }>(
      sql`
        SELECT table_name, column_name FROM information_schema.columns
        WHERE table_name IN ('external_sources', 'external_refs')
        ORDER BY table_name, ordinal_position
      `,
    );
    const names = (table: string) =>
      columns.filter((c) => c.table_name === table).map((c) => c.column_name);
    expect(names("external_sources")).toEqual(["id", "name", "url_template", "enabled"]);
    expect(names("external_refs")).toEqual(["id", "source_id", "kind", "name", "url"]);
  });

  it("rejects a second entry with the same source, kind and name", async () => {
    const sourceId = await seedSource();
    await testDb.execute(sql`
      INSERT INTO external_refs (source_id, kind, name, url)
      VALUES (${sourceId}, 'monster', 'Goblin', 'https://aidedd.org/dnd/monstres.php?cle=goblin')
    `);
    const rejection = await testDb
      .execute(sql`
        INSERT INTO external_refs (source_id, kind, name, url)
        VALUES (${sourceId}, 'monster', 'Goblin', 'https://other.example.com/goblin')
      `)
      .catch((error: unknown) => error);
    // The postgres driver wraps the violation: the code and the
    // constraint name live on the cause chain.
    expect(isUniqueViolation(rejection)).toBe(true);
    const cause = (rejection as { cause?: { constraint_name?: string } }).cause;
    expect(cause?.constraint_name).toBe("external_refs_entry_uq");
  });

  it("lets the same kind+name live under two sources and two kinds under one source", async () => {
    const aidedd = await seedSource("aidedd.org");
    const tools = await seedSource("5e.tools");
    await testDb.execute(sql`
      INSERT INTO external_refs (source_id, kind, name, url)
      VALUES (${aidedd}, 'monster', 'Goblin', 'https://aidedd.org/dnd/monstres.php?cle=goblin'),
             (${tools}, 'monster', 'Goblin', 'https://5e.tools/bestiary.html#goblin'),
             (${aidedd}, 'item', 'Goblin', 'https://aidedd.org/dnd/objets.php?cle=goblin')
    `);
    const rows = await testDb.execute<{ source: string; kind: string }>(
      sql`SELECT s.name AS source, r.kind FROM external_refs r JOIN external_sources s ON s.id = r.source_id ORDER BY s.name, r.kind`,
    );
    expect(rows).toHaveLength(3);
    expect(rows.map((row) => `${row.source}:${row.kind}`)).toEqual([
      "5e.tools:monster",
      "aidedd.org:item",
      "aidedd.org:monster",
    ]);
  });

  it("cascades entry deletion when their source row goes", async () => {
    const sourceId = await seedSource();
    await testDb.execute(sql`
      INSERT INTO external_refs (source_id, kind, name, url)
      VALUES (${sourceId}, 'spell', 'Fireball', 'https://aidedd.org/dnd/sorts.php?cle=fireball')
    `);
    await testDb.execute(sql`DELETE FROM external_sources WHERE id = ${sourceId}`);
    const rows = await testDb.execute(sql`SELECT id FROM external_refs`);
    expect(rows).toHaveLength(0);
  });
});
