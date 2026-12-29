import { Module } from "@nestjs/common";
import { AssetsModule } from "../assets/assets.module.js";
import { SettingsModule } from "../settings/settings.module.js";
import { BackupsController } from "./backups.controller.js";
import { BackupsService } from "./backups.service.js";
import { DUMP_DATABASE, dumpDatabase } from "./dump.js";

/**
 * Backups (backups-and-restore capability): the daily run the
 * application schedules itself — a database dump streamed to the backup
 * store, the asset mirror, the completion marker, the retention — and
 * the administrator's state read and manual download. The store's
 * primitives come from AssetsModule (one endpoint, the assets'
 * credentials); the scheduling is the audit's (ScheduleModule is global).
 */
@Module({
  imports: [AssetsModule, SettingsModule],
  controllers: [BackupsController],
  providers: [{ provide: DUMP_DATABASE, useValue: dumpDatabase }, BackupsService],
  exports: [BackupsService],
})
export class BackupsModule {}
