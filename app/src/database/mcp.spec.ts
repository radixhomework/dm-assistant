import { sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resetTables, testDb } from "../testing/test-db.js";

/**
 * Migration of the mcp-server capability: the `mcp_tokens`, `proposals`
 * and `annotations` tables. CI proves the SQL file runs on a genuinely
 * fresh database (db:migrate step); this spec pins the migrated schema's
 * contract against the database db:migrate produced (truncated between
 * specs): the hashed-secret uniqueness, the cumulative scope enum, and
 * the delete rules — a token dies with its account, a proposal or an
 * annotation dies with its record, and both survive their token and
 * their author (history is kept).
 */
describe("0015_mcp migration", () => {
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

  async function insertToken(
    accountId: string,
    hash = crypto.randomUUID(),
  ): Promise<string> {
    const id = crypto.randomUUID();
    await testDb.execute(
      sql`INSERT INTO mcp_tokens (id, account_id, name, token_hash, scope, lifetime_days, expires_at)
          VALUES (${id}, ${accountId}, 'harness', ${hash}, 'read', 90, now() + interval '90 days')`,
    );
    return id;
  }

  it("creates the three tables with their columns", async () => {
    // lifetime_days and expires_at arrive with 0016 (ALTER TABLE ADD
    // COLUMN: at the end, in ordinal order).
    expect(await columns("mcp_tokens")).toEqual([
      "id",
      "account_id",
      "name",
      "token_hash",
      "scope",
      "created_at",
      "revoked_at",
      "lifetime_days",
      "expires_at",
    ]);
    expect(await columns("proposals")).toEqual([
      "id",
      "entity_id",
      "content",
      "justification",
      "status",
      "source_token_id",
      "created_by",
      "created_at",
      // The decision columns arrive with 0017 (ALTER TABLE ADD COLUMN:
      // at the end, in ordinal order).
      "decided_at",
      "decided_by",
    ]);
    expect(await columns("annotations")).toEqual([
      "id",
      "entity_id",
      "kind",
      "message",
      "source_token_id",
      "created_by",
      "created_at",
      "resolved_at",
      "resolved_by",
    ]);
  });

  it("refuses two tokens sharing a hash", async () => {
    const accountId = await insertUser();
    const hash = crypto.randomUUID();
    await insertToken(accountId, hash);
    await expect(insertToken(accountId, hash)).rejects.toThrow();
  });

  it("limits the scope and the proposal status to their enums", async () => {
    const accountId = await insertUser();
    await expect(
      testDb.execute(
        sql`INSERT INTO mcp_tokens (account_id, name, token_hash, scope, lifetime_days, expires_at)
            VALUES (${accountId}, 'harness', ${crypto.randomUUID()}, 'admin', 90, now() + interval '90 days')`,
      ),
    ).rejects.toThrow();

    const entityId = await insertEntity();
    await expect(
      testDb.execute(
        sql`INSERT INTO proposals (entity_id, content, justification, status)
            VALUES (${entityId}, '{}', 'why', 'applied')`,
      ),
    ).rejects.toThrow();
  });

  it("defaults a proposal to proposed and an annotation to unresolved coherence", async () => {
    const entityId = await insertEntity();
    await testDb.execute(
      sql`INSERT INTO proposals (entity_id, content, justification)
          VALUES (${entityId}, '{}', 'why')`,
    );
    await testDb.execute(
      sql`INSERT INTO annotations (entity_id, message)
          VALUES (${entityId}, 'a flag')`,
    );
    const proposal = await testDb.execute<{ status: string }>(
      sql`SELECT status FROM proposals`,
    );
    const annotation = await testDb.execute<{ kind: string; resolved_at: Date | null }>(
      sql`SELECT kind, resolved_at FROM annotations`,
    );
    expect(proposal[0]?.status).toBe("proposed");
    expect(annotation[0]?.kind).toBe("coherence");
    expect(annotation[0]?.resolved_at).toBeNull();
  });

  it("deletes the tokens with their account", async () => {
    const accountId = await insertUser();
    await insertToken(accountId);
    await testDb.execute(sql`DELETE FROM users WHERE id = ${accountId}`);
    const rows = await testDb.execute(sql`SELECT id FROM mcp_tokens`);
    expect(rows.length).toBe(0);
    expect(await deleteRule("mcp_tokens_account_id_users_id_fk")).toBe("CASCADE");
  });

  it("deletes the proposals and annotations with their record", async () => {
    const accountId = await insertUser();
    const entityId = await insertEntity();
    await testDb.execute(
      sql`INSERT INTO proposals (entity_id, content, justification, created_by)
          VALUES (${entityId}, '{}', 'why', ${accountId})`,
    );
    await testDb.execute(
      sql`INSERT INTO annotations (entity_id, message, created_by)
          VALUES (${entityId}, 'a flag', ${accountId})`,
    );
    await testDb.execute(sql`DELETE FROM entities WHERE id = ${entityId}`);
    expect(
      (await testDb.execute(sql`SELECT id FROM proposals`)).length,
    ).toBe(0);
    expect(
      (await testDb.execute(sql`SELECT id FROM annotations`)).length,
    ).toBe(0);
    expect(await deleteRule("proposals_entity_id_entities_id_fk")).toBe("CASCADE");
    expect(await deleteRule("annotations_entity_id_entities_id_fk")).toBe("CASCADE");
  });

  it("keeps the proposals and annotations when their token and author go", async () => {
    const accountId = await insertUser();
    const tokenId = await insertToken(accountId);
    const entityId = await insertEntity();
    await testDb.execute(
      sql`INSERT INTO proposals (entity_id, content, justification, source_token_id, created_by)
          VALUES (${entityId}, '{}', 'why', ${tokenId}, ${accountId})`,
    );
    await testDb.execute(
      sql`INSERT INTO annotations (entity_id, message, source_token_id, created_by)
          VALUES (${entityId}, 'a flag', ${tokenId}, ${accountId})`,
    );

    await testDb.execute(sql`DELETE FROM users WHERE id = ${accountId}`);

    const proposals = await testDb.execute<{
      source_token_id: string | null;
      created_by: string | null;
    }>(sql`SELECT source_token_id, created_by FROM proposals`);
    const annotations = await testDb.execute<{
      source_token_id: string | null;
      created_by: string | null;
    }>(sql`SELECT source_token_id, created_by FROM annotations`);
    // The rows survive, no longer naming their author or token.
    expect(proposals).toEqual([{ source_token_id: null, created_by: null }]);
    expect(annotations).toEqual([{ source_token_id: null, created_by: null }]);
    expect(await deleteRule("proposals_source_token_id_mcp_tokens_id_fk")).toBe("SET NULL");
    expect(await deleteRule("annotations_created_by_users_id_fk")).toBe("SET NULL");
  });
});

/**
 * The lifetime columns of mcp-token-lifecycle: both NOT NULL, so a
 * token can never be stored without an expiry, and the backfill gives
 * a pre-existing token the default lifetime counted from its creation.
 */
describe("0016_token_lifecycle migration", () => {
  beforeEach(resetTables);

  async function notNull(table: string, column: string): Promise<boolean> {
    const rows = await testDb.execute<{ is_nullable: string }>(
      sql`SELECT is_nullable FROM information_schema.columns
          WHERE table_name = ${table} AND column_name = ${column}`,
    );
    return rows[0]?.is_nullable === "NO";
  }

  it("makes the lifetime and the expiry mandatory", async () => {
    expect(await notNull("mcp_tokens", "lifetime_days")).toBe(true);
    expect(await notNull("mcp_tokens", "expires_at")).toBe(true);

    const accountId = crypto.randomUUID();
    await testDb.execute(
      sql`INSERT INTO users (id, email, username, display_name, password_hash)
          VALUES (${accountId}, ${`${accountId}@instance.local`}, ${accountId}, 'DM', 'x')`,
    );
    await expect(
      testDb.execute(
        sql`INSERT INTO mcp_tokens (account_id, name, token_hash, scope)
            VALUES (${accountId}, 'harness', ${crypto.randomUUID()}, 'read')`,
      ),
    ).rejects.toThrow();
  });

  it("gives an existing token the default lifetime from its creation", async () => {
    // The backfill is a one-off statement of the migration file: this
    // pins what it does, by replaying it over a row written as 0015
    // would have (no lifetime columns), in a transaction that is rolled
    // back so the table keeps its NOT NULL constraints.
    await testDb.transaction(async (tx) => {
      // The table as 0016 found it: nothing mandatory yet.
      await tx.execute(sql`ALTER TABLE mcp_tokens ALTER COLUMN lifetime_days DROP NOT NULL`);
      await tx.execute(sql`ALTER TABLE mcp_tokens ALTER COLUMN expires_at DROP NOT NULL`);
      const accountId = crypto.randomUUID();
      await tx.execute(
        sql`INSERT INTO users (id, email, username, display_name, password_hash)
            VALUES (${accountId}, ${`${accountId}@instance.local`}, ${accountId}, 'DM', 'x')`,
      );
      const id = crypto.randomUUID();
      await tx.execute(
        sql`INSERT INTO mcp_tokens (id, account_id, name, token_hash, scope, created_at, lifetime_days, expires_at)
            VALUES (${id}, ${accountId}, 'legacy', ${crypto.randomUUID()}, 'read',
                    now() - interval '10 days', NULL, NULL)`,
      );
      await tx.execute(sql`
        UPDATE "mcp_tokens"
        SET "lifetime_days" = 90,
            "expires_at" = "created_at" + interval '90 days'
        WHERE "lifetime_days" IS NULL OR "expires_at" IS NULL
      `);
      const [row] = await tx.execute<{ lifetime_days: number; days_left: number }>(
        sql`SELECT lifetime_days, extract(day from expires_at - now())::int AS days_left
            FROM mcp_tokens WHERE id = ${id}`,
      );
      expect(row?.lifetime_days).toBe(90);
      // Created 10 days ago with a 90-day lifetime: 80 days remain
      // (the comparison below the minute's drift).
      expect(row?.days_left).toBeGreaterThanOrEqual(79);
      expect(row?.days_left).toBeLessThanOrEqual(80);
      // Rolling back undoes the dropped constraints and the row.
      throw new Rollback();
    }).catch((error: unknown) => {
      if (!(error instanceof Rollback)) throw error;
    });
    expect(await notNull("mcp_tokens", "lifetime_days")).toBe(true);
  });
});

class Rollback extends Error {}
