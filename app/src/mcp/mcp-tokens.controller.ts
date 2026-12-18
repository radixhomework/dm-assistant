import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Req,
} from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { createMcpTokenSchema } from "@dm/schemas";
import type { AuthedRequest } from "../auth/auth.guard.js";
import { McpTokensService } from "./mcp-tokens.service.js";

/**
 * Minting a secret is sensitive — creation and rotation alike: 10 per
 * account and minute. The opt-in guard keys an authenticated request on
 * its account, so accounts behind one address each get the budget.
 */
export const MCP_TOKEN_MINT_THROTTLE = { default: { limit: 10, ttl: 60_000 } };

/**
 * MCP token self-management (mcp-tokens capability): every
 * authenticated account manages its own tokens — no admin guard, the
 * account is read from the session. Only `POST` (creation) and
 * `POST :id/rotate` ever carry a secret. Two distinct verbs for two
 * distinct meanings: `revoke` switches a token off and keeps it,
 * `DELETE` removes it.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The `:id` of a token route, or the not-found answer. A malformed id
 * is no token of the account: refused here, before the database is
 * asked to compare a UUID column with a string that is not one. */
export function tokenIdOf(id: string): string {
  if (!UUID.test(id)) {
    throw new NotFoundException({ code: "mcp_token_not_found", message: "mcp_token_not_found" });
  }
  return id;
}

@Controller("api/account/mcp-tokens")
export class McpTokensController {
  constructor(private readonly tokens: McpTokensService) {}

  @Get()
  list(@Req() req: AuthedRequest) {
    return this.tokens.list(req.user!.id);
  }

  @Throttle(MCP_TOKEN_MINT_THROTTLE)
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
  @Post(":id/revoke")
  async revoke(@Req() req: AuthedRequest, @Param("id") id: string) {
    await this.tokens.revoke(req.user!.id, tokenIdOf(id));
  }

  @Throttle(MCP_TOKEN_MINT_THROTTLE)
  @Post(":id/rotate")
  rotate(@Req() req: AuthedRequest, @Param("id") id: string) {
    return this.tokens.rotate(req.user!.id, tokenIdOf(id));
  }

  @HttpCode(204)
  @Delete(":id")
  async delete(@Req() req: AuthedRequest, @Param("id") id: string) {
    await this.tokens.delete(req.user!.id, tokenIdOf(id));
  }
}
