/**
 * Where a backup lives (design decisions 2, 4 and 5). Under the prefix
 * of the backup bucket:
 *
 *   <prefix>/db/<stamp>.dump      a database dump
 *   <prefix>/db/<stamp>.ok        its completion marker
 *   <prefix>/assets/<key>         the asset mirror: the asset bucket's
 *                                 keys, under the keys the database
 *                                 references
 *
 * and in the asset bucket itself, the trash area (`assets/trash.ts`):
 * a deleted asset's objects, waiting for a backup to cover their loss.
 */
import { untrash } from "../assets/trash.js";

export class BackupLayout {
  constructor(readonly prefix: string) {}

  /** Every dump and marker sits under it. */
  get db(): string {
    return `${this.prefix}/db/`;
  }

  /** The mirror of the asset bucket, root included. */
  get assets(): string {
    return `${this.prefix}/assets/`;
  }

  dump(stamp: string): string {
    return `${this.db}${stamp}.dump`;
  }

  marker(stamp: string): string {
    return `${this.db}${stamp}.ok`;
  }

  /** Where the mirror holds an object of the asset bucket — a trashed
   * one under the key it was trashed from, never under a trash name. */
  mirror(key: string): string {
    return `${this.assets}${untrash(key)}`;
  }

  /** Whether a key is the mirror's own. */
  isMirror(key: string): boolean {
    return key.startsWith(this.assets);
  }
}

/**
 * The run's name: UTC, to the millisecond, in a form that sorts — the
 * newest dump is the last key.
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

const DUMP_SUFFIX = ".dump";
const MARKER_SUFFIX = ".ok";

/**
 * The dumps and markers of a listing under `layout.db`, by stamp. Only
 * the run's own names count: a file the operator put there is not ours
 * to select or to delete.
 */
export function dumpEntries(
  objects: ReadonlyArray<{ key: string }>,
  layout: BackupLayout,
): { dumps: Map<string, string>; markers: Set<string> } {
  const dumps = new Map<string, string>();
  const markers = new Set<string>();
  for (const { key } of objects) {
    if (!key.startsWith(layout.db)) continue;
    const name = key.slice(layout.db.length);
    let stamp: string | null = null;
    if (name.endsWith(DUMP_SUFFIX)) stamp = name.slice(0, -DUMP_SUFFIX.length);
    else if (name.endsWith(MARKER_SUFFIX)) stamp = name.slice(0, -MARKER_SUFFIX.length);
    if (stamp === null || stampOf(stamp) === null) continue;
    if (name.endsWith(DUMP_SUFFIX)) dumps.set(stamp, key);
    else markers.add(stamp);
  }
  return { dumps, markers };
}

export type StoredBackup = { stamp: string; key: string };
