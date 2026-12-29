import { api } from "./client.js";
import type { BackupState } from "@dm/schemas";

/** The backups as the administrator sees them (backups-and-restore
 * capability): whether the scheduled run is configured, the last run's
 * outcome, the retention and the schedule. */

export const BACKUPS_PATH = "/api/admin/backups";
export const DATABASE_DOWNLOAD_PATH = `${BACKUPS_PATH}/database`;

export function fetchBackupState(): Promise<BackupState> {
  return api<BackupState>(BACKUPS_PATH);
}

/**
 * The manual database download: a navigation to the endpoint. The answer
 * is an attachment, so the browser saves the file and the page stays.
 * A `fetch` would have to hold the whole dump in memory to hand it over;
 * the browser streams it to disk instead. The few refusals the endpoint
 * has — no session, a `dm` account, the rate limit, a dump that could not
 * be produced — the browser then shows as its own answer.
 */
export function downloadDatabase(): void {
  const link = document.createElement("a");
  link.href = DATABASE_DOWNLOAD_PATH;
  // A hint to download rather than open: the server's own header names
  // the file.
  link.download = "";
  document.body.append(link);
  link.click();
  link.remove();
}
