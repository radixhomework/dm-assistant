import type { StoredObjectInfo } from "../assets/storage.service.js";
import { TRASH_PREFIX } from "../assets/trash.js";
import { backupEntries, type BackupLayout, type StoredBackup } from "./layout.js";

/**
 * The decisions of a backup run, as pure functions (design decisions 4,
 * 5 and 6): what the trash purge destroys, what the retention deletes,
 * and which scheduled backup a restore selects. Each takes the store's
 * listings and returns keys — the service runs them.
 */

/**
 * The trash objects a scheduled run destroys: those trashed before the
 * run began — the run's dump was taken after that moment, so it
 * references none of them (design decision 5). One trashed during the
 * run waits for the next; an object the store dates not at all waits
 * too.
 *
 * The store may date its objects to whole seconds: one trashed after
 * the run began, in the same second, would read as earlier than it. The
 * comparison is at that precision — such an object waits for the next
 * run, which is the safe direction.
 */
export function planTrashPurge(objects: ReadonlyArray<StoredObjectInfo>, startedAt: Date): string[] {
  const cutoff = Math.floor(startedAt.getTime() / 1000) * 1000;
  return objects
    .filter(
      (object) =>
        object.key.startsWith(TRASH_PREFIX) &&
        object.lastModified !== null &&
        object.lastModified.getTime() < cutoff,
    )
    .map((object) => object.key);
}

/**
 * The keys the retention deletes (design decision 6) among the
 * scheduled backups of a directory listing: the marked ones beyond
 * `keep`, oldest first, each with its marker — zero keeps every marked
 * one — and every unmarked archive but the current run's, which is
 * marked by the time the retention runs. An archive without a marker is
 * another run's failure and goes whatever its number.
 *
 * The run's own marked backup is never among them, whatever its stamp:
 * a clock that went back dates it before backups that are older, and a
 * run that deleted the backup it just made would report one that is not
 * there. It holds one of the `keep` places; the surplus is counted on
 * the others.
 *
 * The backups on demand are never candidates: the retention reads the
 * scheduled directory alone, and nothing under `manual/` is destroyed
 * by the application.
 */
export function planRetention(
  objects: ReadonlyArray<StoredObjectInfo>,
  keep: number,
  currentStamp: string,
  layout: BackupLayout,
): string[] {
  const directory = layout.scheduled;
  const { archives, markers } = backupEntries(objects, directory);
  const doomed = new Set<string>();
  for (const [stamp, key] of archives) {
    if (!markers.has(stamp) && stamp !== currentStamp) doomed.add(key);
  }
  if (keep > 0) {
    const marked = [...archives.keys()].filter(
      (stamp) => markers.has(stamp) && stamp !== currentStamp,
    );
    marked.sort(byStamp);
    // The current backup takes a place only if it is there to be kept.
    const places = keep - (markers.has(currentStamp) && archives.has(currentStamp) ? 1 : 0);
    for (const stamp of marked.slice(0, Math.max(0, marked.length - places))) {
      doomed.add(archives.get(stamp)!);
      doomed.add(layout.marker("scheduled", stamp));
    }
  }
  return [...doomed];
}

/**
 * Code-unit order, not locale order: the stamps are made to sort as
 * dates, whatever the runtime's locale.
 */
function byStamp(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * The runbook's rule as a function: the newest scheduled backup that
 * has its marker, or nothing. A newer one without it is a run that
 * failed — not a backup, whatever its date.
 */
export function pickLatestBackup(
  objects: ReadonlyArray<{ key: string }>,
  layout: BackupLayout,
): StoredBackup | null {
  const { archives, markers } = backupEntries(objects, layout.scheduled);
  let latest: StoredBackup | null = null;
  for (const [stamp, key] of archives) {
    if (markers.has(stamp) && (latest === null || stamp > latest.stamp)) latest = { stamp, key };
  }
  return latest;
}
