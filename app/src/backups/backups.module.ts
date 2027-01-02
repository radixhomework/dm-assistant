import { Module } from "@nestjs/common";
import { AssetsModule } from "../assets/assets.module.js";
import { SettingsModule } from "../settings/settings.module.js";
import { BackupsController } from "./backups.controller.js";
import { BackupsService } from "./backups.service.js";
import { DUMP_DATABASE, dumpDatabase } from "./dump.js";
import { APPLIED_SCHEMA, appliedSchemaTag } from "./manifest.js";

/**
 * Backups (backups-and-restore, on-demand-backup): the run the
 * application schedules itself and the one the administrator starts —
 * each an archive of the dump and the images, with its completion
 * marker; the scheduled one alone cleans up (trash purge, retention) —
 * and the administrator's state read, download and deletion. The
 * store's primitives come from AssetsModule (one endpoint, the assets'
 * credentials); the scheduling is the audit's (ScheduleModule is global).
 */
@Module({
  imports: [AssetsModule, SettingsModule],
  controllers: [BackupsController],
  providers: [
    { provide: DUMP_DATABASE, useValue: dumpDatabase },
    { provide: APPLIED_SCHEMA, useValue: appliedSchemaTag },
    BackupsService,
  ],
  exports: [BackupsService],
})
export class BackupsModule {}
