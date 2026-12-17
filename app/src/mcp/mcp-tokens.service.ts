import { createHash, randomBytes } from "node:crypto";
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { and, asc, eq, isNull } from "drizzle-orm";
import type { CreateMcpTokenInput, McpTokenScope } from "@dm/schemas";
import { DB, type Db } from "../database/database.module.js";
import { mcpTokens, users } from "../database/schema.js";

/** A token as its owner sees it — never the hash, never the secret. */
export type McpTokenView = {
  id: string;
  name: string;
  scope: McpTokenScope;
  createdAt: Date;
  revokedAt: Date | null;
};

/** The one-time answer of a creation: the view plus the secret. */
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

function viewOf(row: typeof mcpTokens.$inferSelect): McpTokenView {
  return {
    id: row.id,
    name: row.name,
    scope: row.scope,
    createdAt: row.createdAt,
    revokedAt: row.revokedAt,
  };
}

/**
 * MCP token lifecycle (mcp-tokens capability): every account creates,
 * lists and revokes its own tokens. The secret exists in memory for
 * the duration of the creation request — returned once, then gone.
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
    return rows.map(viewOf);
  }

  /**
   * Revocation is final and immediate. A token of another account is
   * unknown — the owner's list is the only one the caller may touch.
   */
  async revoke(accountId: string, id: string): Promise<McpTokenView> {
    const [row] = await this.db
      .update(mcpTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(mcpTokens.id, id), eq(mcpTokens.accountId, accountId)))
      .returning();
    if (!row) {
      throw new NotFoundException({
        code: "mcp_token_not_found",
        message: "mcp_token_not_found",
      });
    }
    return viewOf(row);
  }

  /**
   * Resolves a presented secret on every MCP request — no caching: a
   * revocation or a blocked account takes effect on the next request.
   * Null for anything that is not a live token of a live account.
   */
  async authenticate(secret: string): Promise<McpCaller | null> {
    const [row] = await this.db
      .select({
        tokenId: mcpTokens.id,
        scope: mcpTokens.scope,
        revokedAt: mcpTokens.revokedAt,
        accountId: users.id,
        status: users.status,
      })
      .from(mcpTokens)
      .innerJoin(users, eq(mcpTokens.accountId, users.id))
      .where(and(eq(mcpTokens.tokenHash, hashMcpTokenSecret(secret)), isNull(mcpTokens.revokedAt)))
      .limit(1);
    if (!row || row.status !== "active") {
      return null;
    }
    return { tokenId: row.tokenId, accountId: row.accountId, scope: row.scope };
  }
}
