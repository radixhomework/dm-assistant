import { NotFoundException } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resetTables, testDb } from "../testing/test-db.js";
import { UsersService } from "../users/users.service.js";
import {
  generateMcpTokenSecret,
  hashMcpTokenSecret,
  MCP_TOKEN_PREFIX,
  McpTokensService,
} from "./mcp-tokens.service.js";

async function insertUser(username: string, status = "active"): Promise<string> {
  const id = crypto.randomUUID();
  await testDb.execute(
    sql`INSERT INTO users (id, email, username, display_name, password_hash, status)
        VALUES (${id}, ${`${username}@instance.local`}, ${username}, ${username}, 'x', ${status})`,
  );
  return id;
}

describe("McpTokensService (database)", () => {
  const service = new McpTokensService(testDb);
  let alice: string;
  let bob: string;

  beforeAll(resetTables);
  beforeEach(async () => {
    await resetTables();
    alice = await insertUser("alice");
    bob = await insertUser("bob");
  });

  it("creates a token whose secret is returned once and never stored", async () => {
    const created = await service.create(alice, { name: "claude", scope: "read" });

    expect(created).toMatchObject({ name: "claude", scope: "read", revokedAt: null });
    expect(created.secret).toMatch(/^dmt_[A-Za-z0-9_-]{43}$/);
    expect(created.secret.startsWith(MCP_TOKEN_PREFIX)).toBe(true);

    // The row holds the hash of the secret, nothing from which the
    // secret can be read back.
    const rows = await testDb.execute<{ token_hash: string }>(
      sql`SELECT token_hash FROM mcp_tokens`,
    );
    expect(rows[0]?.token_hash).toBe(hashMcpTokenSecret(created.secret));
    expect(rows[0]?.token_hash).not.toContain(created.secret);

    const listed = await service.list(alice);
    expect(listed).toEqual([
      {
        id: created.id,
        name: "claude",
        scope: "read",
        createdAt: created.createdAt,
        revokedAt: null,
      },
    ]);
    expect(JSON.stringify(listed)).not.toContain("secret");
    expect(JSON.stringify(listed)).not.toContain("hash");
  });

  it("lists only the owner's tokens, oldest first", async () => {
    await service.create(alice, { name: "a1", scope: "read" });
    await service.create(bob, { name: "b1", scope: "propose" });
    await service.create(alice, { name: "a2", scope: "annotate" });

    expect((await service.list(alice)).map((token) => token.name)).toEqual(["a1", "a2"]);
    expect((await service.list(bob)).map((token) => token.name)).toEqual(["b1"]);
  });

  it("revokes an owned token; /mcp refuses it from then on", async () => {
    const created = await service.create(alice, { name: "claude", scope: "read" });
    expect(await service.authenticate(created.secret)).toEqual({
      tokenId: created.id,
      accountId: alice,
      scope: "read",
    });

    const revoked = await service.revoke(alice, created.id);
    expect(revoked.revokedAt).toBeInstanceOf(Date);
    expect((await service.list(alice))[0]?.revokedAt).toEqual(revoked.revokedAt);
    expect(await service.authenticate(created.secret)).toBeNull();
  });

  it("refuses to revoke a token of another account", async () => {
    const created = await service.create(alice, { name: "claude", scope: "read" });

    await expect(service.revoke(bob, created.id)).rejects.toBeInstanceOf(NotFoundException);
    expect((await service.list(alice))[0]?.revokedAt).toBeNull();
    expect(await service.authenticate(created.secret)).not.toBeNull();
  });

  it("refuses an unknown secret", async () => {
    expect(await service.authenticate("dmt_" + "x".repeat(43))).toBeNull();
  });

  it("refuses the token of a blocked account, and accepts it again once unblocked", async () => {
    const created = await service.create(alice, { name: "claude", scope: "annotate" });
    await testDb.execute(sql`UPDATE users SET status = 'blocked' WHERE id = ${alice}`);
    expect(await service.authenticate(created.secret)).toBeNull();

    await testDb.execute(sql`UPDATE users SET status = 'active' WHERE id = ${alice}`);
    expect(await service.authenticate(created.secret)).toEqual({
      tokenId: created.id,
      accountId: alice,
      scope: "annotate",
    });
  });

  it("refuses a secret whose account is gone", async () => {
    const created = await service.create(alice, { name: "claude", scope: "read" });
    await testDb.execute(sql`DELETE FROM users WHERE id = ${alice}`);
    expect(await service.authenticate(created.secret)).toBeNull();
  });

  it("deleting an account deletes its tokens and keeps the history it authored", async () => {
    const created = await service.create(alice, { name: "claude", scope: "propose" });
    const entityId = crypto.randomUUID();
    await testDb.execute(
      sql`INSERT INTO entities (id, slug, type, perimeter, title)
          VALUES (${entityId}, 'waterdeep', 'places', 'world', 'Waterdeep')`,
    );
    await testDb.execute(
      sql`INSERT INTO proposals (entity_id, content, justification, source_token_id, created_by)
          VALUES (${entityId}, '{}', 'why', ${created.id}, ${alice})`,
    );
    await testDb.execute(
      sql`INSERT INTO annotations (entity_id, message, source_token_id, created_by)
          VALUES (${entityId}, 'a flag', ${created.id}, ${alice})`,
    );

    // An administrator deletes alice (bob acts).
    await new UsersService(testDb).deleteUser(alice, bob);

    expect(await service.authenticate(created.secret)).toBeNull();
    expect(
      (await testDb.execute(sql`SELECT id FROM mcp_tokens`)).length,
    ).toBe(0);
    const proposals = await testDb.execute<{
      source_token_id: string | null;
      created_by: string | null;
    }>(sql`SELECT source_token_id, created_by FROM proposals`);
    const annotations = await testDb.execute<{
      source_token_id: string | null;
      created_by: string | null;
    }>(sql`SELECT source_token_id, created_by FROM annotations`);
    expect(proposals).toEqual([{ source_token_id: null, created_by: null }]);
    expect(annotations).toEqual([{ source_token_id: null, created_by: null }]);
  });
});

describe("MCP token secret helpers", () => {
  it("generates a fresh secret every call", () => {
    expect(generateMcpTokenSecret()).not.toBe(generateMcpTokenSecret());
  });

  it("hashes deterministically", () => {
    expect(hashMcpTokenSecret("dmt_abc")).toBe(hashMcpTokenSecret("dmt_abc"));
    expect(hashMcpTokenSecret("dmt_abc")).not.toBe(hashMcpTokenSecret("dmt_abd"));
  });
});
