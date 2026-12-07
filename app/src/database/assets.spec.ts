import { sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resetTables, testDb } from "../testing/test-db.js";

/**
 * Round-1 migration of the assets capability: the `assets` table
 * (original + thumbnail per upload) and `asset_references` (record →
 * asset, recomputed on every save). CI proves the SQL file runs on a
 * genuinely fresh database (db:migrate step); this spec pins the
 * migrated schema's contract against the database db:migrate produced
 * (truncated between specs): the ARCHITECTURE §5 shape and the two
 * foreign-key actions the deletion guard relies on.
 */
describe("0013_assets migration", () => {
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

  /** The foreign-key actions, ordered by constraint name: the asset
   * reference (RESTRICT) sorts before the entity reference (CASCADE). */
  async function fkActions(
    table: string,
  ): Promise<{ on_update: string; on_delete: string }[]> {
    // Postgres encodes the actions as single characters.
    const actions: Record<string, string> = {
      a: "NO ACTION",
      c: "CASCADE",
      r: "RESTRICT",
    };
    const rows = await testDb.execute<{ update: string; del: string }>(
      sql`
        SELECT confupdtype AS update, confdeltype AS del
        FROM pg_constraint
        WHERE conrelid = ${table}::regclass AND contype = 'f'
        ORDER BY conname
      `,
    );
    return rows.map((row) => ({
      on_update: actions[row.update],
      on_delete: actions[row.del],
    }));
  }

  it("creates assets with the ARCHITECTURE §5 shape", async () => {
    expect(await columns("assets")).toEqual([
      "id",
      "s3_key",
      "thumbnail_key",
      "file_name",
      "content_type",
      "size",
      "width",
      "height",
      "uploaded_by",
      "uploaded_at",
      // The asset-folders round appends the organization folder
      // (ALTER TABLE lands it after the R1 columns).
      "folder_id",
    ]);
  });

  it("gives asset_references the composite primary key and its index", async () => {
    expect(await columns("asset_references")).toEqual(["entity_id", "asset_id"]);
    const rows = await testDb.execute<{ indexname: string }>(
      sql`SELECT indexname FROM pg_indexes WHERE tablename = 'asset_references' ORDER BY indexname`,
    );
    expect(rows.map((row) => row.indexname)).toEqual([
      "asset_references_asset_id_idx",
      "asset_references_pk",
    ]);
  });

  it("drops references with their record and protects referenced assets", async () => {
    expect(await fkActions("asset_references")).toEqual([
      { on_update: "NO ACTION", on_delete: "RESTRICT" },
      { on_update: "NO ACTION", on_delete: "CASCADE" },
    ]);
  });
});
