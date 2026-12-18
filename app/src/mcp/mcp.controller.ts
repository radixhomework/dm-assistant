import { All, Controller, Headers, Logger, Req, Res } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import type { ZodError } from "zod";
import { MCP_ARGUMENTS_INVALID } from "@dm/schemas";
import type { McpCaller } from "./mcp-tokens.service.js";
import type { McpToolDefinition, McpToolError } from "./mcp-tools.js";
import type { Request, Response } from "express";
import { mcpToolInputs, scopeAllows } from "@dm/schemas";
import { AnnotationsService } from "../annotations/annotations.service.js";
import { AuditService } from "../audit/audit.service.js";
import { EntitiesService } from "../entities/entities.service.js";
import { TagsService } from "../entities/tags.service.js";
import { ProposalsService } from "../proposals/proposals.service.js";
import { SearchService } from "../search/search.service.js";
import { Public } from "../auth/public.decorator.js";
import { McpTokensService } from "./mcp-tokens.service.js";
import { buildMcpTools, toolErrorOf } from "./mcp-tools.js";

/**
 * Rate limit of `/mcp` (ARCHITECTURE §8): per client address, a
 * runaway harness must not hammer the database. Requests past the
 * limit answer 429 before any MCP handling.
 */
export const MCP_THROTTLE = { default: { limit: 120, ttl: 60_000 } };

export const MCP_PATH = "/mcp";

/** The `Authorization: Bearer <secret>` of an MCP request, or null. */
export function bearerOf(authorization: string | undefined): string | null {
  const match = /^Bearer (\S+)$/.exec(authorization ?? "");
  return match ? match[1] : null;
}

/**
 * MCP mount (ARCHITECTURE §7): Streamable HTTP, stateless — every
 * request is self-contained, answered with JSON, no MCP session.
 *
 * Authentication is the opaque Bearer token of the owner account
 * (mcp-tokens capability); the session guard has no business here
 * (`@Public`). The tools are the closed list of `mcp-tools.ts`, and the
 * scope is checked here before a tool runs — the FIRST lock of the
 * double lock. The second lives in the application services the two
 * write tools call, which re-check the scope themselves and never
 * write a record.
 */
@Public()
@Controller()
export class McpController {
  private readonly logger = new Logger(McpController.name);

  constructor(
    private readonly tokens: McpTokensService,
    private readonly search: SearchService,
    private readonly entities: EntitiesService,
    private readonly tags: TagsService,
    private readonly audit: AuditService,
    private readonly proposals: ProposalsService,
    private readonly annotations: AnnotationsService,
  ) {}

  @Throttle(MCP_THROTTLE)
  @All(MCP_PATH)
  async handle(
    @Req() req: Request,
    @Res() res: Response,
    @Headers("authorization") authorization?: string,
  ): Promise<void> {
    // Resolved on every request: a revocation or a blocked account
    // takes effect on the next call.
    const secret = bearerOf(authorization);
    const caller = secret ? await this.tokens.authenticate(secret) : null;
    if (!caller) {
      this.logger.warn(`MCP ${req.method} refused: no valid token`);
      res.setHeader("WWW-Authenticate", "Bearer");
      res.status(401).json({ error: "unauthorized" });
      return;
    }
    this.logger.debug(`MCP ${req.method} request`);

    const server = new McpServer({ name: "dm-assistant", version: "0.0.0" });
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined, // stateless — ARCHITECTURE.md §2
      enableJsonResponse: true,
    });

    for (const tool of buildMcpTools(this.toolDeps())) {
      server.registerTool(
        tool.name,
        {
          title: tool.title,
          description: tool.description,
          inputSchema: mcpToolInputs[tool.name].shape,
          annotations: { readOnlyHint: tool.readOnly },
        },
        async (args: Record<string, unknown>) => {
          // First lock: the adapter checks the scope before anything runs.
          if (!scopeAllows(caller.scope, tool.scope)) {
            return toolErrorResult({
              code: "mcp_scope_insufficient",
              message: `The token's '${caller.scope}' scope does not allow '${tool.name}' (needs '${tool.scope}').`,
            });
          }
          try {
            const result = await tool.run(args, caller, this.toolDeps());
            return textResult(result);
          } catch (error) {
            this.logger.debug(`MCP tool ${tool.name} failed: ${String(error)}`);
            return toolErrorResult(toolErrorOf(error));
          }
        },
      );
    }

    res.on("close", () => {
      void transport.close();
      void server.close();
    });

    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  }

  private toolDeps() {
    return {
      search: this.search,
      entities: this.entities,
      tags: this.tags,
      audit: this.audit,
      proposals: this.proposals,
      annotations: this.annotations,
    };
  }
}

function textResult(result: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }],
  };
}

/** A failed call is data in a successful answer (`isError`), never a
 * failed request: the harness reads the code and corrects itself. */
function toolErrorResult(error: { code: string; message: string; issues?: unknown }) {
  return {
    isError: true as const,
    content: [{ type: "text" as const, text: JSON.stringify(error) }],
  };
}
