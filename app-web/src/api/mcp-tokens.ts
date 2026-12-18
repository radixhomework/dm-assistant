import { api } from "./client.js";

/** The cumulative scope levels of an MCP token (read < annotate < propose). */
export type McpTokenScope = "read" | "annotate" | "propose";

/** Derived by the server: a revocation wins over an expiry. */
export type McpTokenState = "active" | "expired" | "revoked";

export type McpToken = {
  id: string;
  name: string;
  scope: McpTokenScope;
  /** The lifetime chosen at creation, in days: what a rotation restarts. */
  lifetimeDays: number;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  state: McpTokenState;
};

/** The one-time answer of a creation or a rotation: the token plus its secret. */
export type CreatedMcpToken = McpToken & { secret: string };

const BASE = "/api/account/mcp-tokens";

export function fetchMcpTokens(): Promise<McpToken[]> {
  return api<McpToken[]>(BASE);
}

/** The only request that ever carries the secret. */
export function createMcpToken(input: {
  name: string;
  scope: McpTokenScope;
  lifetimeDays: number;
}): Promise<CreatedMcpToken> {
  return api<CreatedMcpToken>(BASE, { method: "POST", body: input });
}

/** Switches the token off and keeps it. */
export function revokeMcpToken(id: string): Promise<void> {
  return api<void>(`${BASE}/${id}/revoke`, { method: "POST" });
}

/**
 * Replaces the secret: the previous one stops working immediately, the
 * expiry restarts. The only other request, with creation, that carries
 * a secret.
 */
export function rotateMcpToken(id: string): Promise<CreatedMcpToken> {
  return api<CreatedMcpToken>(`${BASE}/${id}/rotate`, { method: "POST" });
}

/** Removes the token, whatever its state. The proposals it created stay. */
export function deleteMcpToken(id: string): Promise<void> {
  return api<void>(`${BASE}/${id}`, { method: "DELETE" });
}

/** Where a harness reaches this instance's MCP server: same origin,
 * single door (ARCHITECTURE §1). */
export function mcpEndpoint(): string {
  return `${window.location.origin}/mcp`;
}
