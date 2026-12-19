import { sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { resetTables, testDb } from "../testing/test-db.js";

/**
 * Migration 0017 (proposal-review, round 1): the decision columns of
 * `proposals` and `annotations`. The suite applies the SQL files to a
 * genuinely fresh database before any spec loads; this spec pins what
 * the migrated schema promises the review path — the three columns
 * exist and stay optional, since no row carries a decision before the
 * DM takes one — and the decider reference dies with its account while
 * the decision itself stays.
 */
describe("0017_review_decisions migration", () => {
  beforeEach(resetTables);

  async function nullable(table: string, column: string): Promise<boolean> {
    const rows = await testDb.execute<{ is_nullable: string }>(
      sql`SELECT is_nullable FROM information_schema.columns
          WHERE table_name = ${table} AND column_name = ${column}`,
    );
    expect(rows.length).toBe(1);
    return rows[0]?.is_nullable === "YES";
  }

  async function deleteRule(constraint: string): Promise<string | undefined> {
    const rows = await testDb.execute<{ del: string }>(
      sql`
        SELECT rc.delete_rule AS del
        FROM information_schema.referential_constraints rc
        WHERE rc.constraint_name = ${constraint}
      `,
    );
    expect(rows.length).toBe(1);
    return rows[0]?.del;
  }

  async function insertUser(): Promise<string> {
    const id = crypto.randomUUID();
    await testDb.execute(
      sql`INSERT INTO users (id, email, username, display_name, password_hash)
          VALUES (${id}, ${`${id}@instance.local`}, ${id}, 'DM', 'x')`,
    );
    return id;
  }

  async function insertEntity(): Promise<string> {
    const id = crypto.randomUUID();
    await testDb.execute(
      sql`INSERT INTO entities (id, slug, type, perimeter, title)
          VALUES (${id}, ${id}, 'places', 'world', 'A place')`,
    );
    return id;
  }

  it("adds the three decision columns, all optional", async () => {
    expect(await nullable("proposals", "decided_at")).toBe(true);
    expect(await nullable("proposals", "decided_by")).toBe(true);
    expect(await nullable("annotations", "resolved_by")).toBe(true);
  });

  it("stores a proposal and an annotation without any decision", async () => {
    const entityId = await insertEntity();
    await testDb.execute(
      sql`INSERT INTO proposals (entity_id, content, justification)
          VALUES (${entityId}, '{}', 'why')`,
    );
    await testDb.execute(
      sql`INSERT INTO annotations (entity_id, message) VALUES (${entityId}, 'a flag')`,
    );
    const proposal = await testDb.execute<{
      decided_at: Date | null;
      decided_by: string | null;
    }>(sql`SELECT decided_at, decided_by FROM proposals`);
    const annotation = await testDb.execute<{ resolved_by: string | null }>(
      sql`SELECT resolved_by FROM annotations`,
    );
    expect(proposal).toEqual([{ decided_at: null, decided_by: null }]);
    expect(annotation).toEqual([{ resolved_by: null }]);
  });

  it("clears the decider with the account and keeps the decision", async () => {
    const accountId = await insertUser();
    const entityId = await insertEntity();
    await testDb.execute(
      sql`INSERT INTO proposals (entity_id, content, justification, status, decided_at, decided_by)
          VALUES (${entityId}, '{}', 'why', 'accepted', now(), ${accountId})`,
    );
    await testDb.execute(
      sql`INSERT INTO annotations (entity_id, message, resolved_at, resolved_by)
          VALUES (${entityId}, 'a flag', now(), ${accountId})`,
    );

    await testDb.execute(sql`DELETE FROM users WHERE id = ${accountId}`);

    // The decisions stay — when they were taken is kept — no longer
    // naming who took them.
    const proposal = await testDb.execute<{
      status: string;
      decided: boolean;
      decided_by: string | null;
    }>(sql`SELECT status, decided_at IS NOT NULL AS decided, decided_by FROM proposals`);
    const annotation = await testDb.execute<{
      resolved: boolean;
      resolved_by: string | null;
    }>(sql`SELECT resolved_at IS NOT NULL AS resolved, resolved_by FROM annotations`);
    expect(proposal).toEqual([{ status: "accepted", decided: true, decided_by: null }]);
    expect(annotation).toEqual([{ resolved: true, resolved_by: null }]);
    expect(await deleteRule("proposals_decided_by_users_id_fk")).toBe("SET NULL");
    expect(await deleteRule("annotations_resolved_by_users_id_fk")).toBe("SET NULL");
  });
});
