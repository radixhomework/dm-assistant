import { Module } from "@nestjs/common";
import { EntitiesModule } from "../entities/entities.module.js";
import { ProposalsService } from "./proposals.service.js";

/**
 * Modification proposals (proposals-and-annotations capability): the
 * application service every adapter — MCP today, the review UI next —
 * goes through to create one. EntitiesModule is imported for the record
 * READ and the read-only guard only: no write path reaches this module.
 */
@Module({
  imports: [EntitiesModule],
  providers: [ProposalsService],
  exports: [ProposalsService],
})
export class ProposalsModule {}
