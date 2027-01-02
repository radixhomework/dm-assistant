import {
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  Logger,
  NotFoundException,
  Param,
  Post,
  PreconditionFailedException,
  Res,
  UseGuards,
} from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { Response } from "express";
import type { Readable } from "node:stream";
import { backupStateSchema, type BackupState } from "@dm/schemas";
import { AdminGuard } from "../auth/admin.guard.js";
import {
  BackupRunningError,
  BackupsNotConfiguredError,
  BackupsService,
  ManualBackupNotFoundError,
} from "./backups.service.js";

/**
 * Starting a backup on demand is rate-limited per account: each one
 * runs pg_dump over the whole live database and reads every image, so a
 * held key must not start a backup a keystroke.
 */
export const START_THROTTLE = { default: { limit: 3, ttl: 3_600_000 } };

/**
 * Downloading one is rate-limited more loosely: an operator restores
 * more than one archive in a sitting.
 */
export const DOWNLOAD_THROTTLE = { default: { limit: 10, ttl: 3_600_000 } };

/** Stable codes (on-demand-backup, design decision 7), translated client-side like every refusal. */
export const DOWNLOAD_FAILED = "backup_download_failed";
const RUNNING = "backup_running";
const NOT_CONFIGURED = "backup_not_configured";
const NOT_FOUND = "backup_not_found";

const refusal = (code: string): { code: string; message: string } => ({ code, message: code });

/** The file the browser saves: the instance's name, the backup's UTC moment. */
export function archiveFileName(stamp: string): string {
  return `dm-assistant-${stamp}.tar`;
}

/**
 * The answer of an archive under way. Its own type is opaque to
 * browsers: an attachment is never rendered, and is not kept in a cache.
 */
function sendAsDownload(response: Response, name: string): void {
  response.status(200);
  response.setHeader("Content-Type", "application/x-tar");
  response.setHeader("Content-Disposition", `attachment; filename="${name}"`);
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Cache-Control", "no-store");
}

/**
 * The backups for administrators only (backups-and-restore,
 * on-demand-backup): the state of the scheduled ones and the backups on
 * demand — started here, downloaded here, deleted here. The download
 * streams an archive from the backup store through the application: the
 * store is never exposed.
 */
@Controller("api/admin/backups")
@UseGuards(AdminGuard)
export class BackupsController {
  private readonly logger = new Logger(BackupsController.name);

  constructor(private readonly backups: BackupsService) {}

  @Get()
  async state(): Promise<BackupState> {
    return backupStateSchema.parse(await this.backups.state());
  }

  @Post("manual")
  @HttpCode(202)
  @Throttle(START_THROTTLE)
  start(): { stamp: string } {
    try {
      return { stamp: this.backups.startBackupOnDemand() };
    } catch (error) {
      if (error instanceof BackupRunningError) throw new ConflictException(refusal(RUNNING));
      if (error instanceof BackupsNotConfiguredError) {
        throw new PreconditionFailedException(refusal(NOT_CONFIGURED));
      }
      throw error;
    }
  }

  @Get("manual/:stamp")
  @Throttle(DOWNLOAD_THROTTLE)
  async download(@Param("stamp") stamp: string, @Res() response: Response): Promise<void> {
    let archive: Readable;
    try {
      archive = await this.backups.openBackupOnDemand(stamp);
    } catch (error) {
      if (error instanceof ManualBackupNotFoundError) throw new NotFoundException(refusal(NOT_FOUND));
      this.logger.warn(`Backup "${stamp}" could not be opened: ${String(error)}`);
      throw new PreconditionFailedException(refusal(DOWNLOAD_FAILED));
    }
    // The headers go with the archive's first byte: before it, a refusal
    // is still an answer, a JSON one.
    archive.once("data", () => sendAsDownload(response, archiveFileName(stamp)));
    archive.on("error", (error: Error) => {
      this.logger.warn(`Backup "${stamp}" could not be downloaded: ${String(error)}`);
      if (response.headersSent) {
        response.destroy(error);
        return;
      }
      response.status(503).json(refusal(DOWNLOAD_FAILED));
    });
    // A client that walks away ends the read rather than holding the
    // store's connection for nobody.
    response.on("close", () => archive.destroy());
    archive.pipe(response);
  }

  @Delete("manual/:stamp")
  @HttpCode(204)
  async remove(@Param("stamp") stamp: string): Promise<void> {
    try {
      await this.backups.deleteBackupOnDemand(stamp);
    } catch (error) {
      if (error instanceof ManualBackupNotFoundError) throw new NotFoundException(refusal(NOT_FOUND));
      throw error;
    }
  }
}
