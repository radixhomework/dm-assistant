import { createHash, randomBytes } from "node:crypto";
import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { and, asc, eq, gt, isNull } from "drizzle-orm";
import type { CreateMcpTokenInput, McpTokenScope } from "@dm/schemas";
import { DB, type Db } from "../database/database.module.js";
import { mcpTokens, users } from "../database/schema.js";

/** A token's state, derived: a revocation wins over an expiry. */
export type McpTokenState = "active" | "expired" | "revoked";

/** A token as its owner sees it — never the hash, never the secret. */
export type McpTokenView = {
  id: string;
  name: string;
  scope: McpTokenScope;
  lifetimeDays: number;
  createdAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
  state: McpTokenState;
};

/** The one-time answer of a creation or a rotation: the view plus the secret. */
export type CreatedMcpToken = McpTokenView & { secret: string };

/** What a verified Bearer token resolves to. */
export type McpCaller = {
  tokenId: string;
  accountId: string;
  scope: McpTokenScope;
};

export const MCP_TOKEN_PREFIX = "dmt_";

/** The secret: the prefix plus 256 random bits in base64url. */
export function generateMcpTokenSecret(): string {
  return MCP_TOKEN_PREFIX + randomBytes(32).toString("base64url");
}

/**
 * Only the SHA-256 of the secret is stored. A slow password hash buys
 * nothing here: the secret carries 256 random bits, there is no
 * low-entropy guessing to defend against, and the hash is looked up on
 * every MCP request.
 */
export function hashMcpTokenSecret(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

function stateOf(row: Pick<typeof mcpTokens.$inferSelect, "expiresAt" | "revokedAt">, now = new Date()): McpTokenState {
  if (row.revokedAt !== null) return "revoked";
  return row.expiresAt.getTime() > now.getTime() ? "active" : "expired";
}

function viewOf(row: typeof mcpTokens.$inferSelect): McpTokenView {
  return {
    id: row.id,
    name: row.name,
    scope: row.scope,
    lifetimeDays: row.lifetimeDays,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    revokedAt: row.revokedAt,
    state: stateOf(row),
  };
}

function tokenNotFound(): NotFoundException {
  return new NotFoundException({
    code: "mcp_token_not_found",
    message: "mcp_token_not_found",
  });
}

/**
 * MCP token lifecycle (mcp-tokens capability): every account creates,
 * lists, rotates, revokes and deletes its own tokens. A secret exists in
 * memory for the duration of the request that mints it — returned once,
 * then gone. A token of another account is unknown: the owner's list is
 * the only one the caller may touch.
 */
@Injectable()
export class McpTokensService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async create(accountId: string, input: CreateMcpTokenInput): Promise<CreatedMcpToken> {
    const secret = generateMcpTokenSecret();
    const [row] = await this.db
      .insert(mcpTokens)
      .values({
        accountId,
        name: input.name,
        tokenHash: hashMcpTokenSecret(secret),
        scope: input.scope,
        lifetimeDays: input.lifetimeDays,
        expiresAt: expiryFrom(input.lifetimeDays),
      })
      .returning();
    return { ...viewOf(row), secret };
  }

  async list(accountId: string): Promise<McpTokenView[]> {
    const rows = await this.db
      .select()
      .from(mcpTokens)
      .where(eq(mcpTokens.accountId, accountId))
      .orderBy(asc(mcpTokens.createdAt));
    const now = new Date();
    return rows.map((row) => ({ ...viewOf(row), state: stateOf(row, now) }));
  }

  /**
   * Rotation replaces the secret of an existing token: the previous one
   * dies with the hash, the expiry restarts from now with the token's
   * own lifetime, and a token that was merely expired comes back. A
   * revoked token stays dead — recreate it for a new grant.
   */
  async rotate(accountId: string, id: string): Promise<CreatedMcpToken> {
    return this.db.transaction(async (tx) => {
      // The row is locked: a revocation racing a rotation resolves one
      // way or the other, never both.
      const [existing] = await tx
        .select()
        .from(mcpTokens)
        .where(and(eq(mcpTokens.id, id), eq(mcpTokens.accountId, accountId)))
        .for("update")
        .limit(1);
      if (!existing) {
        throw tokenNotFound();
      }
      if (existing.revokedAt !== null) {
        throw new ConflictException({
        code: "mcp_token_revoked",
        message: "mcp_token_revoked",
      });
      }
      const secret = generateMcpTokenSecret();
      const [row] = await tx
        .update(mcpTokens)
        .set({
          tokenHash: hashMcpTokenSecret(secret),
          expiresAt: expiryFrom(existing.lifetimeDays),
        })
        .where(eq(mcpTokens.id, existing.id))
        .returning();
      return { ...viewOf(row), secret };
    });
  }

  /**
   * Revocation switches the token off and keeps the row — the "stop
   * without deleting" action. Final until a deletion or a new token.
   */
  async revoke(accountId: string, id: string): Promise<McpTokenView> {
    const [row] = await this.db
      .update(mcpTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(mcpTokens.id, id), eq(mcpTokens.accountId, accountId)))
      .returning();
    if (!row) {
      throw tokenNotFound();
    }
    return viewOf(row);
  }

  /**
   * Deletion removes the row, whatever its state. The proposals and
   * annotations created through the token survive it without their token
   * reference (ON DELETE SET NULL).
   */
  async delete(accountId: string, id: string): Promise<void> {
    const rows = await this.db
      .delete(mcpTokens)
      .where(and(eq(mcpTokens.id, id), eq(mcpTokens.accountId, accountId)))
      .returning({ id: mcpTokens.id });
    if (rows.length === 0) {
      throw tokenNotFound();
    }
  }

  /**
   * Resolves a presented secret on every MCP request — no caching: a
   * revocation, an expiry or a blocked account takes effect on the next
   * request. Null for anything that is not a live token of a live
   * account.
   */
  async authenticate(secret: string): Promise<McpCaller | null> {
    const [row] = await this.db
      .select({
        tokenId: mcpTokens.id,
        scope: mcpTokens.scope,
        accountId: users.id,
        status: users.status,
      })
      .from(mcpTokens)
      .innerJoin(users, eq(mcpTokens.accountId, users.id))
      .where(
        and(
          eq(mcpTokens.tokenHash, hashMcpTokenSecret(secret)),
          isNull(mcpTokens.revokedAt),
          gt(mcpTokens.expiresAt, new Date()),
        ),
      )
      .limit(1);
    if (!row || row.status !== "active") {
      return null;
    }
    return { tokenId: row.tokenId, accountId: row.accountId, scope: row.scope };
  }
}

function expiryFrom(lifetimeDays: number): Date {
  return new Date(Date.now() + lifetimeDays * 24 * 60 * 60 * 1000);
}
