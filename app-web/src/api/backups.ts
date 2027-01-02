import { api } from "./client.js";
import type { BackupState } from "@dm/schemas";

/**
 * The backups as the administrator sees them (backups-and-restore,
 * on-demand-backup): whether the scheduled run is configured, the last
 * scheduled run's outcome, the retention, the schedule — and the backups
 * on demand, which are started, downloaded and deleted from here.
 */

export const BACKUPS_PATH = "/api/admin/backups";
const ON_DEMAND_PATH = `${BACKUPS_PATH}/manual`;

export function fetchBackupState(): Promise<BackupState> {
  return api<BackupState>(BACKUPS_PATH);
}

/** Starts a backup on demand; resolves with its stamp. The run goes on in the background. */
export function startBackup(): Promise<{ stamp: string }> {
  return api<{ stamp: string }>(ON_DEMAND_PATH, { method: "POST" });
}

/** Deletes a backup on demand from the backup store. */
export function deleteBackup(stamp: string): Promise<void> {
  return api<void>(`${ON_DEMAND_PATH}/${stamp}`, { method: "DELETE" });
}

/**
 * The download of a backup on demand: a navigation to the endpoint. The
 * answer is an attachment, so the browser saves the file and the page
 * stays. A `fetch` would have to hold the whole archive in memory to hand
 * it over; the browser streams it to disk instead. The refusals the
 * endpoint has — no session, a `dm` account, the rate limit, a store
 * that cannot be reached — the browser then shows as its own answer.
 */
export function downloadBackup(stamp: string): void {
  const link = document.createElement("a");
  link.href = `${ON_DEMAND_PATH}/${stamp}`;
  // A hint to download rather than open: the server's own header names
  // the file.
  link.download = "";
  document.body.append(link);
  link.click();
  link.remove();
}
