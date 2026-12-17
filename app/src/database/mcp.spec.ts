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
      sql`INSERT INTO mcp_tokens (id, account_id, name, token_hash, scope)
          VALUES (${id}, ${accountId}, 'harness', ${hash}, 'read')`,
    );
    return id;
  }

  it("creates the three tables with their columns", async () => {
    expect(await columns("mcp_tokens")).toEqual([
      "id",
      "account_id",
      "name",
      "token_hash",
      "scope",
      "created_at",
      "revoked_at",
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
        sql`INSERT INTO mcp_tokens (account_id, name, token_hash, scope)
            VALUES (${accountId}, 'harness', ${crypto.randomUUID()}, 'admin')`,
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
