import { Module } from "@nestjs/common";
import { AnnotationsModule } from "../annotations/annotations.module.js";
import { AuditModule } from "../audit/audit.module.js";
import { EntitiesModule } from "../entities/entities.module.js";
import { ProposalsModule } from "../proposals/proposals.module.js";
import { SearchModule } from "../search/search.module.js";
import { McpController } from "./mcp.controller.js";
import { McpTokensController } from "./mcp-tokens.controller.js";
import { McpTokensService } from "./mcp-tokens.service.js";

/**
 * The MCP mount (ARCHITECTURE §7) and the token lifecycle behind it
 * (mcp-tokens capability): one input adapter over the same application
 * services as the REST API. It imports EntitiesModule, SearchModule
 * and AuditModule to READ, and ProposalsModule / AnnotationsModule to
 * CREATE proposals and annotations — the only writes a harness can
 * cause. No record write path is imported here.
 */
@Module({
  imports: [
    EntitiesModule,
    SearchModule,
    AuditModule,
    ProposalsModule,
    AnnotationsModule,
  ],
  controllers: [McpController, McpTokensController],
  providers: [McpTokensService],
})
export class McpModule {}
