import { Module } from "@nestjs/common";
import { ScheduleModule } from "@nestjs/schedule";
import { AssetsModule } from "../assets/assets.module.js";
import { AuditController } from "./audit.controller.js";
import { AuditService } from "./audit.service.js";

/**
 * The coherence audit (coherence-audit capability): the gap inventory
 * of the P3 change plus the four read-only checks of P5 — dead links,
 * orphans, template violations, asset anomalies — one endpoint, a
 * daily schedule, report-only (charter rule 7). StorageService comes
 * from AssetsModule for the asset cross-check.
 */
@Module({
  imports: [ScheduleModule.forRoot(), AssetsModule],
  controllers: [AuditController],
  providers: [AuditService],
  exports: [AuditService],
})
export class AuditModule {}
