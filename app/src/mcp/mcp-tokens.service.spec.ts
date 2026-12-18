import { ConflictException, NotFoundException } from "@nestjs/common";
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

/** Rewrites a token's creation and expiry as if `daysAgo` had passed. */
async function ageToken(id: string, daysAgo: number): Promise<void> {
  await testDb.execute(
    sql`UPDATE mcp_tokens
        SET created_at = now() - make_interval(days => ${daysAgo}),
            expires_at = now() - make_interval(days => ${daysAgo}) + make_interval(days => lifetime_days)
        WHERE id = ${id}`,
  );
}

/** Days between now and an expiry (fractional). */
function daysUntil(date: Date): number {
  return (date.getTime() - Date.now()) / (24 * 60 * 60 * 1000);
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
    const created = await service.create(alice, { name: "claude", scope: "read", lifetimeDays: 30 });

    expect(created).toMatchObject({ name: "claude", scope: "read", revokedAt: null, state: "active", lifetimeDays: 30 });
    expect(created.secret).toMatch(/^dmt_[A-Za-z0-9_-]{43}$/);
    expect(created.secret.startsWith(MCP_TOKEN_PREFIX)).toBe(true);
    expect(daysUntil(created.expiresAt)).toBeGreaterThan(29.99);
    expect(daysUntil(created.expiresAt)).toBeLessThanOrEqual(30);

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
        lifetimeDays: 30,
        createdAt: created.createdAt,
        expiresAt: created.expiresAt,
        revokedAt: null,
        state: "active",
      },
    ]);
    expect(JSON.stringify(listed)).not.toContain("secret");
    expect(JSON.stringify(listed)).not.toContain("hash");
  });

  it("lists only the owner's tokens, oldest first", async () => {
    await service.create(alice, { name: "a1", scope: "read", lifetimeDays: 90 });
    await service.create(bob, { name: "b1", scope: "propose", lifetimeDays: 90 });
    await service.create(alice, { name: "a2", scope: "annotate", lifetimeDays: 90 });

    expect((await service.list(alice)).map((token) => token.name)).toEqual(["a1", "a2"]);
    expect((await service.list(bob)).map((token) => token.name)).toEqual(["b1"]);
  });

  it("refuses an expired token, and lists it as expired", async () => {
    const created = await service.create(alice, { name: "claude", scope: "read", lifetimeDays: 10 });
    await ageToken(created.id, 11);

    expect(await service.authenticate(created.secret)).toBeNull();
    expect((await service.list(alice))[0]?.state).toBe("expired");
  });

  it("accepts a token until its expiry", async () => {
    const created = await service.create(alice, { name: "claude", scope: "read", lifetimeDays: 10 });
    await ageToken(created.id, 9);
    expect((await service.authenticate(created.secret))?.tokenId).toBe(created.id);
    expect((await service.list(alice))[0]?.state).toBe("active");
  });

  it("revokes an owned token; /mcp refuses it from then on", async () => {
    const created = await service.create(alice, { name: "claude", scope: "read", lifetimeDays: 90 });
    expect(await service.authenticate(created.secret)).toEqual({
      tokenId: created.id,
      accountId: alice,
      scope: "read",
    });

    const revoked = await service.revoke(alice, created.id);
    expect(revoked.state).toBe("revoked");
    expect((await service.list(alice))[0]).toMatchObject({
      revokedAt: revoked.revokedAt,
      state: "revoked",
    });
    expect(await service.authenticate(created.secret)).toBeNull();
  });

  it("refuses to revoke a token of another account", async () => {
    const created = await service.create(alice, { name: "claude", scope: "read", lifetimeDays: 90 });

    await expect(service.revoke(bob, created.id)).rejects.toBeInstanceOf(NotFoundException);
    expect((await service.list(alice))[0]?.revokedAt).toBeNull();
    expect(await service.authenticate(created.secret)).not.toBeNull();
  });

  describe("rotation", () => {
    it("invalidates the previous secret at once and accepts the new one", async () => {
      const created = await service.create(alice, { name: "claude", scope: "propose", lifetimeDays: 30 });

      const rotated = await service.rotate(alice, created.id);

      expect(rotated.secret).toMatch(/^dmt_[A-Za-z0-9_-]{43}$/);
      expect(rotated.secret).not.toBe(created.secret);
      expect(await service.authenticate(created.secret)).toBeNull();
      expect(await service.authenticate(rotated.secret)).toEqual({
        tokenId: created.id,
        accountId: alice,
        scope: "propose",
      });
    });

    it("restarts the lifetime and revives an expired token", async () => {
      const created = await service.create(alice, { name: "claude", scope: "read", lifetimeDays: 30 });
      await ageToken(created.id, 40);
      expect((await service.list(alice))[0]?.state).toBe("expired");

      const rotated = await service.rotate(alice, created.id);

      expect(rotated.state).toBe("active");
      expect(daysUntil(rotated.expiresAt)).toBeGreaterThan(29.99);
      expect(daysUntil(rotated.expiresAt)).toBeLessThanOrEqual(30);
      expect(rotated.name).toBe("claude");
      expect(rotated.lifetimeDays).toBe(30);
    });

    it("keeps the name and the scope", async () => {
      const created = await service.create(alice, { name: "claude", scope: "annotate", lifetimeDays: 7 });
      const rotated = await service.rotate(alice, created.id);
      expect(rotated).toMatchObject({ id: created.id, name: "claude", scope: "annotate", lifetimeDays: 7 });
    });

    it("refuses a revoked token and leaves it revoked", async () => {
      const created = await service.create(alice, { name: "claude", scope: "read", lifetimeDays: 30 });
      await service.revoke(alice, created.id);

      await expect(service.rotate(alice, created.id)).rejects.toBeInstanceOf(ConflictException);

      const [row] = await service.list(alice);
      expect(row?.state).toBe("revoked");
      expect(row?.revokedAt).not.toBeNull();
      // The stored secret did not move either.
      expect(await testDb.execute(sql`SELECT token_hash FROM mcp_tokens WHERE token_hash = ${hashMcpTokenSecret(created.secret)}`)).toHaveLength(1);
    });

    it("refuses a token of another account", async () => {
      const created = await service.create(alice, { name: "claude", scope: "read", lifetimeDays: 30 });
      await expect(service.rotate(bob, created.id)).rejects.toBeInstanceOf(NotFoundException);
      expect(await service.authenticate(created.secret)).not.toBeNull();
    });

    it("refuses an unknown token", async () => {
      await expect(service.rotate(alice, crypto.randomUUID())).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe("deletion", () => {
    it("removes a token of any state and /mcp refuses its secret", async () => {
      const active = await service.create(alice, { name: "active", scope: "read", lifetimeDays: 90 });
      const expired = await service.create(alice, { name: "expired", scope: "read", lifetimeDays: 5 });
      await ageToken(expired.id, 6);
      const revoked = await service.create(alice, { name: "revoked", scope: "read", lifetimeDays: 90 });
      await service.revoke(alice, revoked.id);

      await service.delete(alice, active.id);
      await service.delete(alice, expired.id);
      await service.delete(alice, revoked.id);

      expect(await service.list(alice)).toEqual([]);
      expect(await service.authenticate(active.secret)).toBeNull();
    });

    it("keeps the proposals created through a deleted token, without their token reference", async () => {
      const created = await service.create(alice, { name: "claude", scope: "propose", lifetimeDays: 90 });
      const entityId = crypto.randomUUID();
      await testDb.execute(
        sql`INSERT INTO entities (id, slug, type, perimeter, title)
            VALUES (${entityId}, 'waterdeep', 'places', 'world', 'Waterdeep')`,
      );
      await testDb.execute(
        sql`INSERT INTO proposals (entity_id, content, justification, source_token_id, created_by)
            VALUES (${entityId}, '{}', 'why', ${created.id}, ${alice})`,
      );

      await service.delete(alice, created.id);

      const proposals = await testDb.execute<{ source_token_id: string | null; created_by: string | null }>(
        sql`SELECT source_token_id, created_by FROM proposals`,
      );
      expect(proposals).toEqual([{ source_token_id: null, created_by: alice }]);
    });

    it("refuses a token of another account", async () => {
      const created = await service.create(alice, { name: "claude", scope: "read", lifetimeDays: 90 });
      await expect(service.delete(bob, created.id)).rejects.toBeInstanceOf(NotFoundException);
      expect((await service.list(alice)).map((token) => token.id)).toEqual([created.id]);
    });
  });

  it("refuses an unknown secret", async () => {
    expect(await service.authenticate("dmt_" + "x".repeat(43))).toBeNull();
  });

  it("refuses the token of a blocked account, and accepts it again once unblocked", async () => {
    const created = await service.create(alice, { name: "claude", scope: "annotate", lifetimeDays: 90 });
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
    const created = await service.create(alice, { name: "claude", scope: "read", lifetimeDays: 90 });
    await testDb.execute(sql`DELETE FROM users WHERE id = ${alice}`);
    expect(await service.authenticate(created.secret)).toBeNull();
  });

  it("deleting an account deletes its tokens and keeps the history it authored", async () => {
    const created = await service.create(alice, { name: "claude", scope: "propose", lifetimeDays: 90 });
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
    expect((await testDb.execute(sql`SELECT id FROM mcp_tokens`)).length).toBe(0);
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
