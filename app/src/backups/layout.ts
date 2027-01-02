/**
 * Where a backup lives (on-demand-backup, design decision 4). Under the
 * prefix of the backup bucket, one directory per kind:
 *
 *   <prefix>/scheduled/<stamp>.tar   the archive of a scheduled run
 *   <prefix>/manual/<stamp>.tar      the archive of a backup on demand
 *   <stamp>.ok                       the completion marker, beside either
 *   <stamp>.ko                       the failure of a backup on demand
 *
 * and in the asset bucket itself, the trash area (`assets/trash.ts`):
 * a deleted asset's objects, waiting for a backup to cover their loss.
 */
import type { BackupKind } from "@dm/schemas";

const ARCHIVE_SUFFIX = ".tar";
const MARKER_SUFFIX = ".ok";
const FAILURE_SUFFIX = ".ko";

export class BackupLayout {
  constructor(readonly prefix: string) {}

  /** Where the scheduled backups sit. */
  get scheduled(): string {
    return this.directory("scheduled");
  }

  /** Where the backups on demand sit. */
  get manual(): string {
    return this.directory("manual");
  }

  /** The directory of a kind: every archive of that kind sits under it. */
  directory(kind: BackupKind): string {
    return `${this.prefix}/${kind}/`;
  }

  archive(kind: BackupKind, stamp: string): string {
    return `${this.directory(kind)}${stamp}${ARCHIVE_SUFFIX}`;
  }

  marker(kind: BackupKind, stamp: string): string {
    return `${this.directory(kind)}${stamp}${MARKER_SUFFIX}`;
  }

  failure(kind: BackupKind, stamp: string): string {
    return `${this.directory(kind)}${stamp}${FAILURE_SUFFIX}`;
  }
}

/**
 * The run's name: UTC, to the millisecond, in a form that sorts — the
 * newest backup is the last key.
 */
export function backupStamp(at: Date): string {
  return at.toISOString().replace(/[-:.]/g, "");
}

/** Parses a stamp back; null for a name that is not one. */
export function stampOf(stamp: string): Date | null {
  const parts = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})Z$/.exec(stamp);
  if (parts === null) return null;
  const [, year, month, day, hour, minute, second, millisecond] = parts;
  const at = new Date(`${year}-${month}-${day}T${hour}:${minute}:${second}.${millisecond}Z`);
  return Number.isNaN(at.getTime()) || backupStamp(at) !== stamp ? null : at;
}

export type StoredBackups = {
  /** The archives, by stamp. */
  archives: Map<string, string>;
  /** The stamps whose completion marker stands. */
  markers: Set<string>;
  /** The recorded failures, by stamp. */
  failures: Map<string, string>;
};

/**
 * The archives, markers and failures of a listing under a kind's
 * directory, by stamp. Only the run's own names count: a file the
 * operator put there is not ours to select or to delete.
 */
export function backupEntries(
  objects: ReadonlyArray<{ key: string }>,
  directory: string,
): StoredBackups {
  const entries: StoredBackups = { archives: new Map(), markers: new Set(), failures: new Map() };
  for (const { key } of objects) {
    if (!key.startsWith(directory)) continue;
    const name = key.slice(directory.length);
    let stamp: string | null = null;
    if (name.endsWith(ARCHIVE_SUFFIX)) stamp = name.slice(0, -ARCHIVE_SUFFIX.length);
    else if (name.endsWith(MARKER_SUFFIX)) stamp = name.slice(0, -MARKER_SUFFIX.length);
    else if (name.endsWith(FAILURE_SUFFIX)) stamp = name.slice(0, -FAILURE_SUFFIX.length);
    if (stamp === null || stampOf(stamp) === null) continue;
    if (name.endsWith(ARCHIVE_SUFFIX)) entries.archives.set(stamp, key);
    else if (name.endsWith(MARKER_SUFFIX)) entries.markers.add(stamp);
    else entries.failures.set(stamp, key);
  }
  return entries;
}

export type StoredBackup = { stamp: string; key: string };
