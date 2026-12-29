import { z } from "zod";

/**
 * The outcome of the last backup run (backups-and-restore, design
 * decision 7): stored as the `settings.last_backup` JSONB and read by
 * the admin panel. A run is `ok` once its completion marker is written;
 * a cleanup step that failed after it is reported beside, never as a
 * failed backup.
 */
export const backupOutcomeSchema = z.object({
  /** When the run began (ISO 8601, UTC). */
  at: z.string(),
  status: z.enum(["ok", "failed"]),
  /** The size of the database dump the store took. */
  dbBytes: z.number().int().nonnegative().optional(),
  /** The objects the run copied to the asset mirror. */
  assetsCopied: z.number().int().nonnegative().optional(),
  /** The trashed objects the run destroyed. */
  trashedDestroyed: z.number().int().nonnegative().optional(),
  /** The database dumps the retention deleted. */
  backupsPruned: z.number().int().nonnegative().optional(),
  /** Why the run failed before its marker. */
  error: z.string().optional(),
  /** Why a cleanup step failed after the marker. */
  cleanupError: z.string().optional(),
});

export type BackupOutcome = z.infer<typeof backupOutcomeSchema>;

/**
 * What the admin panel's Backups tab reads (`GET /api/admin/backups`):
 * whether the scheduled backup runs on this instance, the last run's
 * outcome — null when none was recorded — and the retention and the
 * schedule as configured.
 */
export const backupStateSchema = z.object({
  configured: z.boolean(),
  lastRun: backupOutcomeSchema.nullable(),
  /** Marked database dumps kept; 0 keeps every one. */
  keep: z.number().int().nonnegative(),
  /** The five-field cron expression of the scheduled run. */
  schedule: z.string(),
});

export type BackupState = z.infer<typeof backupStateSchema>;
