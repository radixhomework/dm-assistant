import { Module } from "@nestjs/common";
import { EntitiesModule } from "../entities/entities.module.js";
import {
  ExternalRefsAdminController,
  ExternalRefsController,
  ExternalSourcesAdminController,
  RecordExternalRefsController,
} from "./external-refs.controller.js";
import { ExternalRefsService } from "./external-refs.service.js";

/**
 * The external-references capability (search-and-catalogs round 4): a
 * local catalogue of deep links to external reference sites — sources
 * registry, entries CRUD and bulk import (admin), the DM-wide read
 * feeding the Reference channel and the render-time badge matching
 * (links only — GOVERNANCE §4).
 */
@Module({
  imports: [EntitiesModule],
  controllers: [
    ExternalRefsController,
    RecordExternalRefsController,
    ExternalSourcesAdminController,
    ExternalRefsAdminController,
  ],
  providers: [ExternalRefsService],
})
export class ExternalRefsModule {}
