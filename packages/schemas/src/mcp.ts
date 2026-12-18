import { z } from "zod";
import { slugSchema, updateEntitySchema } from "./entities.js";

/**
 * MCP access tokens (mcp-tokens capability, ARCHITECTURE §7). The scope
 * is a single cumulative LEVEL, not a set of flags: a harness that
 * proposes changes has no use for a token that cannot read the record
 * it proposes on.
 */
export const mcpTokenScopes = ["read", "annotate", "propose"] as const;
export type McpTokenScope = (typeof mcpTokenScopes)[number];

export const mcpTokenScopeSchema = z.enum(mcpTokenScopes);

/** 0 = read, 1 = annotate, 2 = propose: a token reaches a tool when its
 * level is greater than or equal to the tool's. */
export function scopeLevel(scope: McpTokenScope): number {
  return mcpTokenScopes.indexOf(scope);
}

export function scopeAllows(
  tokenScope: McpTokenScope,
  required: McpTokenScope,
): boolean {
  return scopeLevel(tokenScope) >= scopeLevel(required);
}

/** The code of a tool call whose arguments the tool's input schema refused. */
export const MCP_ARGUMENTS_INVALID = "mcp_arguments_invalid";

/** The lifetime bounds of a token, in days. */
export const MCP_TOKEN_MIN_LIFETIME_DAYS = 1;
export const MCP_TOKEN_MAX_LIFETIME_DAYS = 365;

/** What the creation form proposes; the request always carries a value. */
export const MCP_TOKEN_DEFAULT_LIFETIME_DAYS = 90;

const lifetimeDays = z
  .number()
  .int()
  .min(MCP_TOKEN_MIN_LIFETIME_DAYS)
  .max(MCP_TOKEN_MAX_LIFETIME_DAYS);

export const createMcpTokenSchema = z.object({
  name: z.string().trim().min(1).max(80),
  scope: mcpTokenScopeSchema,
  lifetimeDays,
});
export type CreateMcpTokenInput = z.infer<typeof createMcpTokenSchema>;

/** A serialized proposal above this size is refused before it is stored. */
export const PROPOSAL_CONTENT_MAX_BYTES = 64 * 1024;

/**
 * What a harness proposes for one record: the edit form's own
 * vocabulary, partial by nature — only the keys it carries change. The
 * application service merges it over the stored record and validates the
 * result against the template; here only the shape, the non-emptiness
 * and the size are checked.
 */
export const proposalContentSchema = updateEntitySchema
  .refine((content) => Object.keys(content).length > 0, {
    message: "proposal_content_empty",
  })
  .refine(
    // TextEncoder, not Buffer: the package also loads in the browser.
    (content) =>
      new TextEncoder().encode(JSON.stringify(content)).length <=
      PROPOSAL_CONTENT_MAX_BYTES,
    { message: "proposal_content_too_large" },
  );
export type ProposalContent = z.infer<typeof proposalContentSchema>;

export const proposalJustificationSchema = z.string().trim().min(1).max(4000);

export const annotationMessageSchema = z.string().trim().min(1).max(4000);

/**
 * Input schemas of the seven MCP tools (ARCHITECTURE §7). The names are
 * the contract with the harnesses — the tool list is closed.
 */
export const mcpToolInputs = {
  search_records: z.object({
    query: z.string().min(1),
    type: z.string().trim().min(1).optional(),
  }),
  get_record: z.object({ slug: slugSchema }),
  // A free string: an unknown type is a tool error naming it, not a
  // validation failure.
  list_type: z.object({ type: z.string().trim().min(1) }),
  list_tags: z.object({}),
  list_missing: z.object({}),
  annotate: z.object({
    slug: slugSchema,
    message: annotationMessageSchema,
  }),
  propose_modification: z.object({
    slug: slugSchema,
    content: z.record(z.string(), z.unknown()),
    justification: proposalJustificationSchema,
  }),
} as const;

export type SearchRecordsInput = z.infer<typeof mcpToolInputs.search_records>;
export type ProposeModificationInput = z.infer<
  typeof mcpToolInputs.propose_modification
>;
