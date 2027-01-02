import { z } from "zod";

/** The two kinds of backup (on-demand-backup): the scheduled one covers an infrastructure failure, the one on demand a failed upgrade or a move to another environment. */
export const backupKindSchema = z.enum(["scheduled", "manual"]);
export type BackupKind = z.infer<typeof backupKindSchema>;

/**
 * The outcome of a backup run (backups-and-restore, design decision 7):
 * the last scheduled run's is stored as the `settings.last_backup` JSONB
 * and read by the admin panel; a manual run's failure is written beside
 * its archive. A run is `ok` once its completion marker is written; a
 * cleanup step that failed after it is reported beside, never as a
 * failed backup.
 */
export const backupOutcomeSchema = z.object({
  /** When the run began (ISO 8601, UTC). */
  at: z.string(),
  status: z.enum(["ok", "failed"]),
  /** Absent on an outcome recorded before the two kinds existed. */
  kind: backupKindSchema.optional(),
  /** The size of the archive the store took. */
  archiveBytes: z.number().int().nonnegative().optional(),
  /** The images the run put in the archive. */
  assetsArchived: z.number().int().nonnegative().optional(),
  /** The trashed objects the run destroyed — a scheduled run only. */
  trashedDestroyed: z.number().int().nonnegative().optional(),
  /** The scheduled backups the retention deleted — a scheduled run only. */
  backupsPruned: z.number().int().nonnegative().optional(),
  /** Why the run failed before its marker. */
  error: z.string().optional(),
  /** Why a cleanup step failed after the marker. */
  cleanupError: z.string().optional(),
});

export type BackupOutcome = z.infer<typeof backupOutcomeSchema>;

/**
 * One backup on demand as the Backups tab lists it: ready once its
 * completion marker stands beside its archive, failed with the reason —
 * a run that failed, or one a restart interrupted —, running while the
 * run that writes it is under way.
 */
export const manualBackupSchema = z
  .object({
    stamp: z.string(),
    state: z.enum(["running", "ready", "failed"]),
    /** The archive's size; a ready backup alone has one to download. */
    size: z.number().int().nonnegative().optional(),
    /** Why it failed; a failed backup alone has one. */
    error: z.string().optional(),
  })
  .refine((backup) => backup.state !== "ready" || backup.size !== undefined, {
    path: ["size"],
    message: "A ready backup has a size",
  })
  .refine((backup) => backup.state !== "failed" || backup.error !== undefined, {
    path: ["error"],
    message: "A failed backup has a reason",
  });

export type ManualBackup = z.infer<typeof manualBackupSchema>;

/**
 * What the admin panel's Backups tab reads (`GET /api/admin/backups`):
 * whether backups run on this instance, the last scheduled run's
 * outcome — null when none was recorded —, the retention and the
 * schedule as configured, and the backups on demand.
 */
export const backupStateSchema = z.object({
  configured: z.boolean(),
  lastRun: backupOutcomeSchema.nullable(),
  /** Marked scheduled backups kept; 0 keeps every one. */
  keep: z.number().int().nonnegative(),
  /** The five-field cron expression of the scheduled run. */
  schedule: z.string(),
  /** The backups on demand, the newest first. */
  manual: z.array(manualBackupSchema),
});

export type BackupState = z.infer<typeof backupStateSchema>;
