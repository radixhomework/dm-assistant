import { Controller, Get, Inject, Logger, Res, UseGuards } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { Response } from "express";
import { backupStateSchema, type BackupState } from "@dm/schemas";
import { AdminGuard } from "../auth/admin.guard.js";
import { ENV } from "../config/env.js";
import { DUMP_DATABASE, type DumpFn } from "./dump.js";
import { BackupsService, type BackupsEnv } from "./backups.service.js";
import { backupStamp } from "./layout.js";

/**
 * The manual download is rate-limited per account: each one runs pg_dump
 * over the whole live database, so a held key must not start a dump a
 * keystroke.
 */
export const DOWNLOAD_THROTTLE = { default: { limit: 3, ttl: 3_600_000 } };

/** A stable code: the dump could not be produced (pg_dump absent, the
 * database unreachable) — translated client-side like every refusal. */
export const DOWNLOAD_FAILED = "backup_download_failed";

/** The file the browser saves: the instance's name, the UTC moment. */
export function downloadFileName(at: Date): string {
  return `dm-assistant-${backupStamp(at)}.dump`;
}

/**
 * The answer of a dump under way. The dump's own type is opaque to
 * browsers: an attachment is never rendered, and is not kept in a cache.
 */
function sendAsDownload(response: Response, name: string): void {
  response.status(200);
  response.setHeader("Content-Type", "application/octet-stream");
  response.setHeader("Content-Disposition", `attachment; filename="${name}"`);
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Cache-Control", "no-store");
}

/**
 * The backup state and the manual database download (backups-and-restore
 * capability), for administrators only. The download is a dump on
 * demand — the same pipeline as the scheduled run, of the database as it
 * stands — not a copy of the latest stored one; it needs no backup
 * bucket, so it works wherever the application runs.
 */
@Controller("api/admin/backups")
@UseGuards(AdminGuard)
export class BackupsController {
  private readonly logger = new Logger(BackupsController.name);

  constructor(
    private readonly backups: BackupsService,
    @Inject(ENV) private readonly env: BackupsEnv,
    @Inject(DUMP_DATABASE) private readonly dump: DumpFn,
  ) {}

  @Get()
  async state(): Promise<BackupState> {
    return backupStateSchema.parse(await this.backups.state());
  }

  @Get("database")
  @Throttle(DOWNLOAD_THROTTLE)
  download(@Res() response: Response): void {
    const name = downloadFileName(new Date());
    const dump = this.dump(this.env.DATABASE_URL);
    // The headers go with the dump's first byte. Set before it, a dump
    // that cannot start was refused in a JSON body sent as an
    // octet-stream attachment: the administrator saved a `.dump` file
    // holding an error instead of seeing the refusal (PR #27 review).
    dump.once("data", () => sendAsDownload(response, name));
    dump.on("error", (error: Error) => {
      this.logger.warn(`Database download failed: ${String(error)}`);
      // Before the first byte the refusal is still an answer, a JSON
      // one; after it, the transfer can only be cut short.
      if (response.headersSent) {
        response.destroy(error);
        return;
      }
      response.status(503).json({ code: DOWNLOAD_FAILED, message: DOWNLOAD_FAILED });
    });
    // A client that walks away ends the dump rather than leaving pg_dump
    // running for nobody.
    response.on("close", () => dump.destroy());
    dump.pipe(response);
  }
}
