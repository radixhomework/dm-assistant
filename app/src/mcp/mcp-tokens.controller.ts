import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
} from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { createMcpTokenSchema } from "@dm/schemas";
import type { AuthedRequest } from "../auth/auth.guard.js";
import { McpTokensService } from "./mcp-tokens.service.js";

/** Token minting is sensitive: 10 per account and minute. */
export const MCP_TOKEN_CREATE_THROTTLE = { default: { limit: 10, ttl: 60_000 } };

/**
 * MCP token self-management (mcp-tokens capability): every
 * authenticated account manages its own tokens — no admin guard, the
 * account is read from the session. Only `POST` ever carries the
 * secret.
 */
@Controller("api/account/mcp-tokens")
export class McpTokensController {
  constructor(private readonly tokens: McpTokensService) {}

  @Get()
  list(@Req() req: AuthedRequest) {
    return this.tokens.list(req.user!.id);
  }

  @Throttle(MCP_TOKEN_CREATE_THROTTLE)
  @Post()
  create(@Req() req: AuthedRequest, @Body() body: unknown) {
    const parsed = createMcpTokenSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({
        code: "mcp_token_invalid",
        message: "mcp_token_invalid",
      });
    }
    return this.tokens.create(req.user!.id, parsed.data);
  }

  @HttpCode(204)
  @Delete(":id")
  async revoke(@Req() req: AuthedRequest, @Param("id") id: string) {
    await this.tokens.revoke(req.user!.id, id);
  }
}
