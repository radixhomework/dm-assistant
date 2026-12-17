import {
  HttpException,
  NotFoundException,
} from "@nestjs/common";
import {
  mcpToolInputs,
  templateSchemaOf,
  type McpTokenScope,
  type SearchRecordsInput,
} from "@dm/schemas";
import type { AuditService } from "../audit/audit.service.js";
import type { AnnotationsService } from "../annotations/annotations.service.js";
import type { EntitiesService } from "../entities/entities.service.js";
import type { TagsService } from "../entities/tags.service.js";
import type { McpCaller } from "./mcp-tokens.service.js";
import type { ProposalsService } from "../proposals/proposals.service.js";
import type { SearchService } from "../search/search.service.js";

/** The application services the tools read and create through. */
export type McpToolDeps = {
  search: SearchService;
  entities: EntitiesService;
  tags: TagsService;
  audit: AuditService;
  proposals: ProposalsService;
  annotations: AnnotationsService;
};

export type McpToolName = keyof typeof mcpToolInputs;

export type McpToolDefinition = {
  name: McpToolName;
  title: string;
  description: string;
  /** The scope a token needs to call it — checked by the adapter
   * (first lock) and again by the service for the two write tools. */
  scope: McpTokenScope;
  readOnly: boolean;
  run: (args: Record<string, unknown>, caller: McpCaller, deps: McpToolDeps) => Promise<unknown>;
};

/** A tool error: data in a successful MCP answer, not a failed request. */
export type McpToolError = {
  code: string;
  message: string;
  issues?: Array<{ path: string; message: string }>;
};

/**
 * The seven MCP tools (ARCHITECTURE §7) — ONE declarative list, the
 * single place that defines what exists. The list is CLOSED: no tool
 * creates, updates or deletes a record, a tag, an asset, a setting or
 * an account (charter: the harness reads, annotates and proposes; the
 * DM decides). A test pins the list to exactly these names.
 */
export function buildMcpTools(deps: McpToolDeps): McpToolDefinition[] {
  return [
    {
      name: "search_records",
      title: "Search records",
      description:
        "Full-text search over the world's records by title and text field values. " +
        "Returns matches with slug, title, type, perimeter, tags and a snippet; " +
        "an empty result is an empty list.",
      scope: "read",
      readOnly: true,
      run: async (args) => {
        const input = args as SearchRecordsInput;
        return deps.search.search({ q: input.query, type: input.type });
      },
    },
    {
      name: "get_record",
      title: "Get a record",
      description:
        "One record by its slug: slug, type, perimeter, title, tags and fields. " +
        "An unknown slug is an error.",
      scope: "read",
      readOnly: true,
      run: async (args) => {
        const { slug } = args as { slug: string };
        const record = await deps.entities.getBySlug(slug);
        return {
          slug: record.slug,
          type: record.type,
          perimeter: record.perimeter,
          title: record.title,
          tags: record.tags,
          fields: record.fields,
        };
      },
    },
    {
      name: "list_type",
      title: "List a type",
      description:
        "Every record of one template or catalog type, as summaries (slug, title, " +
        "type, perimeter, tags). An unknown type is an error.",
      scope: "read",
      readOnly: true,
      run: async (args) => {
        const { type } = args as { type: string };
        if (!templateSchemaOf(type)) {
          throw new UnknownTypeError(type);
        }
        const records = await deps.entities.list({ type });
        return records.map((record) => ({
          slug: record.slug,
          title: record.title,
          type: record.type,
          perimeter: record.perimeter,
          tags: record.tags,
        }));
      },
    },
    {
      name: "list_tags",
      title: "List tags",
      description:
        "The tag inventory: each distinct tag with the number of records carrying it, " +
        "alphabetically.",
      scope: "read",
      readOnly: true,
      run: async () => deps.tags.inventory(),
    },
    {
      name: "list_missing",
      title: "List missing content",
      description:
        "The inventory of [TO BE SPECIFIED] markers: each record carrying markers, " +
        "with the field keys and notes of its markers. The DM fills them, " +
        "never the harness.",
      scope: "read",
      readOnly: true,
      run: async () => deps.audit.inventory({}),
    },
    {
      name: "annotate",
      title: "Annotate a record",
      description:
        "Flags a coherence inconsistency on a record for the DM. Never changes the " +
        "record; the DM resolves the annotation.",
      scope: "annotate",
      readOnly: false,
      run: async (args, caller) => {
        const { slug, message } = args as { slug: string; message: string };
        return deps.annotations.create({ slug, message }, caller);
      },
    },
    {
      name: "propose_modification",
      title: "Propose a modification",
      description:
        "Proposes changes to a record for the DM to accept or reject: `content` is " +
        "{ title?, tags?, fields? } carrying only what changes, `justification` " +
        "says why. Never changes the record.",
      scope: "propose",
      readOnly: false,
      run: async (args, caller) => {
        const { slug, content, justification } = args as {
          slug: string;
          content: Record<string, unknown>;
          justification: string;
        };
        return deps.proposals.create({ slug, content, justification }, caller);
      },
    },
  ];
}

class UnknownTypeError extends NotFoundException {
  constructor(type: string) {
    super(`Unknown record type '${type}'`);
  }
}

/** The error payload of a failed tool call, from what the services throw. */
export function toolErrorOf(error: unknown): McpToolError {
  if (error instanceof HttpException) {
    const response = error.getResponse();
    if (typeof response === "object" && response !== null) {
      const { code, message, issues } = response as {
        code?: string;
        message?: string | string[];
        issues?: Array<{ path: string; message: string }>;
      };
      const text = Array.isArray(message) ? message.join(", ") : message;
      return {
        code: code ?? "request_failed",
        message: text ?? error.message,
        ...(issues ? { issues } : {}),
      };
    }
    return { code: "request_failed", message: String(response) };
  }
  return { code: "tool_failed", message: error instanceof Error ? error.message : String(error) };
}
