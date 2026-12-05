import { Module } from "@nestjs/common";
import { AuditController } from "./audit.controller.js";
import { AuditService } from "./audit.service.js";

/** Gap inventory now (gap-inventory); the rest of the audit (dead
 * links, orphans, template violations) lands in P5 on this module. */
@Module({
  controllers: [AuditController],
  providers: [AuditService],
})
export class AuditModule {}
