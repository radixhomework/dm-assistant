import type { StoredObjectInfo } from "../assets/storage.service.js";
import { TRASH_PREFIX } from "../assets/trash.js";
import { dumpEntries, type BackupLayout, type StoredBackup } from "./layout.js";

/**
 * The decisions of a backup run, as pure functions (design decisions 4,
 * 5 and 6): what the mirror copies, what the trash purge destroys, what
 * the retention deletes, and which dump a restore selects. Each takes
 * the store's listings and returns keys — the service runs them.
 */

export type MirrorPlan = { source: string; target: string };

/**
 * The copies of the asset mirror: every object of the asset bucket the
 * mirror does not hold yet, under the key the database references. An
 * object of the trash area mirrors under the key it was trashed from,
 * so a dump that still references the asset finds its bytes — and no
 * mirror key ever carries a trash name. Append-only: nothing is planned
 * for a key the mirror holds.
 */
export function planMirror(
  sources: Iterable<string>,
  mirrored: ReadonlySet<string>,
  layout: BackupLayout,
): MirrorPlan[] {
  const plan: MirrorPlan[] = [];
  const planned = new Set<string>();
  for (const source of sources) {
    const target = layout.mirror(source);
    // A trashed object and a live one of the same key name one mirror
    // key: the first one listed is copied, the other has nothing to add.
    if (mirrored.has(target) || planned.has(target)) continue;
    planned.add(target);
    plan.push({ source, target });
  }
  return plan;
}

/**
 * The trash objects a run destroys: those trashed before the run began
 * — the run's dump was taken after that moment, so it references none of
 * them (design decision 5). One trashed during the run waits for the
 * next; an object the store dates not at all waits too.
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
 * The keys the retention deletes (design decision 6): the marked dumps
 * beyond `keep`, oldest first, each with its marker — zero keeps every
 * marked dump — and every unmarked dump but the current run's, which is
 * marked by the time the retention runs. A dump is a backup only with its
 * marker: one without is another run's failure and goes whatever its
 * number.
 *
 * The run's own marked dump is never among them, whatever its stamp: a
 * clock that went back dates it before dumps that are older, and a run
 * that deleted the backup it just made would report one that is not
 * there. It holds one of the `keep` places; the surplus is counted on
 * the others.
 */
export function planRetention(
  objects: ReadonlyArray<StoredObjectInfo>,
  keep: number,
  currentStamp: string,
  layout: BackupLayout,
): string[] {
  const { dumps, markers } = dumpEntries(objects, layout);
  const doomed = new Set<string>();
  for (const [stamp, key] of dumps) {
    if (!markers.has(stamp) && stamp !== currentStamp) doomed.add(key);
  }
  if (keep > 0) {
    const marked = [...dumps.keys()].filter(
      (stamp) => markers.has(stamp) && stamp !== currentStamp,
    );
    marked.sort(byStamp);
    // The current dump takes a place only if it is there to be kept.
    const places = keep - (markers.has(currentStamp) && dumps.has(currentStamp) ? 1 : 0);
    for (const stamp of marked.slice(0, Math.max(0, marked.length - places))) {
      doomed.add(dumps.get(stamp)!);
      doomed.add(layout.marker(stamp));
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
 * The runbook's rule as a function: the newest dump that has its marker,
 * or nothing. A newer dump without one is a run that failed — not a
 * backup, whatever its date.
 */
export function pickLatestBackup(
  objects: ReadonlyArray<{ key: string }>,
  layout: BackupLayout,
): StoredBackup | null {
  const { dumps, markers } = dumpEntries(objects, layout);
  let latest: StoredBackup | null = null;
  for (const [stamp, key] of dumps) {
    if (markers.has(stamp) && (latest === null || stamp > latest.stamp)) latest = { stamp, key };
  }
  return latest;
}
