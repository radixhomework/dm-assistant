import { api } from "./client.js";

/** The cumulative scope levels of an MCP token (read < annotate < propose). */
export type McpTokenScope = "read" | "annotate" | "propose";

export type McpToken = {
  id: string;
  name: string;
  scope: McpTokenScope;
  createdAt: string;
  revokedAt: string | null;
};

/** The one-time answer of a creation: the token plus its secret. */
export type CreatedMcpToken = McpToken & { secret: string };

const BASE = "/api/account/mcp-tokens";

export function fetchMcpTokens(): Promise<McpToken[]> {
  return api<McpToken[]>(BASE);
}

/** The only request that ever carries the secret. */
export function createMcpToken(input: {
  name: string;
  scope: McpTokenScope;
}): Promise<CreatedMcpToken> {
  return api<CreatedMcpToken>(BASE, { method: "POST", body: input });
}

export function revokeMcpToken(id: string): Promise<void> {
  return api<void>(`${BASE}/${id}`, { method: "DELETE" });
}

/** Where a harness reaches this instance's MCP server: same origin,
 * single door (ARCHITECTURE §1). */
export function mcpEndpoint(): string {
  return `${window.location.origin}/mcp`;
}
