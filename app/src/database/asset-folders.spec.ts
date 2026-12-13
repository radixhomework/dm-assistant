import { sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resetTables, testDb } from "../testing/test-db.js";

/**
 * Round-1 migration of the asset-folders capability: the `folders`
 * table and the `assets.folder_id` column. CI proves the SQL file runs
 * on a genuinely fresh database (db:migrate step); this spec pins the
 * migrated schema's contract against the database db:migrate produced
 * (truncated between specs): the case-insensitive unique name, the
 * SET NULL foreign key (deleting a folder never deletes its assets)
 * and the nullability (assets start uncategorized).
 */
describe("0014_asset_folders migration", () => {
  beforeAll(resetTables);
  beforeEach(resetTables);

  async function columns(table: string): Promise<string[]> {
    const rows = await testDb.execute<{ column_name: string }>(
      sql`
        SELECT column_name FROM information_schema.columns
        WHERE table_name = ${table}
        ORDER BY ordinal_position
      `,
    );
    return rows.map((row) => row.column_name);
  }

  it("creates the folders table with its unique case-insensitive name", async () => {
    expect(await columns("folders")).toEqual(["id", "name", "created_at"]);
    // Two inserts differing only by case refuse: the unique index is
    // on lower(name).
    const id1 = crypto.randomUUID();
    await testDb.execute(
      sql`INSERT INTO folders (id, name) VALUES (${id1}, 'Maps')`,
    );
    await expect(
      testDb.execute(
        sql`INSERT INTO folders (id, name) VALUES (${crypto.randomUUID()}, 'maps')`,
      ),
    ).rejects.toThrow();
    const count = await testDb.execute<{ n: string }>(
      sql`SELECT count(*)::text AS n FROM folders`,
    );
    expect(count[0]?.n).toBe("1");
    void id1;
  });

  it("gives assets a nullable folder_id with ON DELETE SET NULL", async () => {
    expect(await columns("assets")).toEqual([
      "id",
      "s3_key",
      "thumbnail_key",
      "file_name",
      "content_type",
      "size",
      "width",
      "height",
      // The column is added by ALTER TABLE: it lands after the R1
      // columns (ordinal order), not between them.
      "uploaded_by",
      "uploaded_at",
      "folder_id",
    ]);
    // The FK action: deleting a folder nulls the assets' folder_id.
    const rows = await testDb.execute<{ update: string; del: string }>(
      sql`
        SELECT update_rule AS update, delete_rule AS del
        FROM information_schema.referential_constraints rc
        JOIN information_schema.constraint_column_usage ccu
          ON ccu.constraint_name = rc.constraint_name
        WHERE rc.constraint_name = 'assets_folder_id_folders_id_fk'
          AND ccu.column_name = 'id'
      `,
    );
    expect(rows.length).toBe(1);
    expect(rows[0]?.del).toBe("SET NULL");
    expect(rows[0]?.update).toBe("NO ACTION");
  });

  it("keeps an asset's folder null until it is assigned", async () => {
    const assetId = crypto.randomUUID();
    await testDb.execute(
      sql`
        INSERT INTO assets (id, s3_key, thumbnail_key, file_name, content_type, size, width, height)
        VALUES (${assetId}, 'k', 't', 'a.png', 'image/png', 1, 1, 1)
      `,
    );
    const rows = await testDb.execute<{ folder_id: string | null }>(
      sql`SELECT folder_id FROM assets WHERE id = ${assetId}`,
    );
    expect(rows[0]?.folder_id).toBeNull();
  });
});
