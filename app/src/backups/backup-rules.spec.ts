import { describe, expect, it } from "vitest";
import type { StoredObjectInfo } from "../assets/storage.service.js";
import { TRASH_PREFIX } from "../assets/trash.js";
import {
  pickLatestBackup,
  planMirror,
  planRetention,
  planTrashPurge,
} from "./backup-rules.js";
import { BackupLayout, backupStamp } from "./layout.js";

/**
 * The decisions of a run as pure functions (tasks 2.2, 2.4, 2.5, 2.6):
 * every case the specs of backups-and-restore name, on listings only.
 */
const layout = new BackupLayout("dm-assistant");

/** A dump dated the n-th day of December 2026, at 03:00 UTC. */
function stampOfDay(day: number): string {
  return backupStamp(new Date(Date.UTC(2026, 11, day, 3, 0, 0)));
}

const stored = (key: string, at = new Date(Date.UTC(2026, 11, 20))): StoredObjectInfo => ({
  key,
  lastModified: at,
});

/** `count` marked backups, from day 1. */
function markedDumps(count: number): StoredObjectInfo[] {
  const objects: StoredObjectInfo[] = [];
  for (let day = 1; day <= count; day += 1) {
    objects.push(stored(layout.dump(stampOfDay(day))), stored(layout.marker(stampOfDay(day))));
  }
  return objects;
}

describe("planMirror", () => {
  it("copies the objects the mirror lacks, and only those", () => {
    const sources = ["assets/a/original", "assets/a/thumbnail.webp", "assets/b/original", "assets/c/original"];
    const mirrored = new Set([layout.mirror("assets/b/original")]);

    const plan = planMirror(sources, mirrored, layout);

    expect(plan).toEqual([
      { source: "assets/a/original", target: `${layout.assets}assets/a/original` },
      { source: "assets/a/thumbnail.webp", target: `${layout.assets}assets/a/thumbnail.webp` },
      { source: "assets/c/original", target: `${layout.assets}assets/c/original` },
    ]);
  });

  it("copies nothing when the mirror holds every object", () => {
    const sources = ["assets/a/original", `${TRASH_PREFIX}assets/b/original`];
    const mirrored = new Set(sources.map((key) => layout.mirror(key)));

    expect(planMirror(sources, mirrored, layout)).toEqual([]);
  });

  it("mirrors a trashed object under the key it was trashed from", () => {
    const plan = planMirror([`${TRASH_PREFIX}assets/a/original`], new Set(), layout);

    expect(plan).toEqual([{ source: "trash/assets/a/original", target: `${layout.assets}assets/a/original` }]);
  });

  it("copies a trashed object whose original key the mirror holds not one more time", () => {
    const trashed = `${TRASH_PREFIX}assets/a/original`;
    const plan = planMirror([trashed], new Set([layout.mirror(trashed)]), layout);

    expect(plan).toEqual([]);
  });

  it("never plans a mirror key under a trash name", () => {
    const sources = [
      "assets/a/original",
      `${TRASH_PREFIX}assets/b/original`,
      `${TRASH_PREFIX}assets/b/thumbnail.webp`,
    ];

    const plan = planMirror(sources, new Set(), layout);

    expect(plan.map(({ target }) => target)).toEqual([
      `${layout.assets}assets/a/original`,
      `${layout.assets}assets/b/original`,
      `${layout.assets}assets/b/thumbnail.webp`,
    ]);
  });

  it("copies one object for a key held both live and trashed", () => {
    // A copy to the trash that succeeded before its original was deleted:
    // the live one is listed first and is copied; its trashed twin adds
    // nothing.
    const plan = planMirror(
      ["assets/a/original", `${TRASH_PREFIX}assets/a/original`],
      new Set(),
      layout,
    );

    expect(plan).toEqual([{ source: "assets/a/original", target: `${layout.assets}assets/a/original` }]);
  });
});

describe("planTrashPurge", () => {
  const startedAt = new Date(Date.UTC(2026, 11, 26, 3, 0, 0));

  it("destroys what was trashed before the run began, and nothing later", () => {
    const objects = [
      stored("trash/assets/old/original", new Date(startedAt.getTime() - 60_000)),
      stored("trash/assets/during-run/original", new Date(startedAt.getTime() + 60_000)),
    ];

    expect(planTrashPurge(objects, startedAt)).toEqual(["trash/assets/old/original"]);
  });

  it("leaves an object trashed in the second the run began: the store dates to the second", () => {
    // The run began at .400; an object trashed at .700 is dated .000 by a
    // store that keeps whole seconds — earlier than the run, to the millisecond.
    const began = new Date(startedAt.getTime() + 400);
    const objects = [
      stored("trash/assets/same-second/original", new Date(startedAt.getTime())),
      stored("trash/assets/second-before/original", new Date(startedAt.getTime() - 1_000)),
    ];

    expect(planTrashPurge(objects, began)).toEqual(["trash/assets/second-before/original"]);
  });

  it("leaves an object the store dates not at all, and a key outside the trash area", () => {
    const objects = [
      { key: "trash/assets/undated/original", lastModified: null },
      stored("assets/live/original", new Date(0)),
    ];

    expect(planTrashPurge(objects, startedAt)).toEqual([]);
  });
});

describe("planRetention", () => {
  it("keeps the newest marked dumps and deletes the surplus with its marker", () => {
    const objects = markedDumps(15);

    const doomed = planRetention(objects, 14, stampOfDay(15), layout);

    expect(doomed.sort()).toEqual([layout.dump(stampOfDay(1)), layout.marker(stampOfDay(1))].sort());
  });

  it("keeps every marked dump at zero", () => {
    expect(planRetention(markedDumps(15), 0, stampOfDay(15), layout)).toEqual([]);
  });

  it("deletes an unmarked dump newer than the marked ones, and keeps the marked ones", () => {
    const objects = [...markedDumps(3), stored(layout.dump(stampOfDay(30)))];

    const doomed = planRetention(objects, 14, stampOfDay(3), layout);

    expect(doomed).toEqual([layout.dump(stampOfDay(30))]);
  });

  it("keeps the current run's dump, present and marked when the retention runs", () => {
    const objects = [...markedDumps(14), stored(layout.dump(stampOfDay(15))), stored(layout.marker(stampOfDay(15)))];

    const doomed = planRetention(objects, 14, stampOfDay(15), layout);

    expect(doomed).toEqual([layout.dump(stampOfDay(1)), layout.marker(stampOfDay(1))]);
  });

  it("never deletes the current run's marked dump, even dated before the others", () => {
    // The clock went back: the run just completed is stamped before
    // three dumps that are in fact older, and one place is to be kept.
    const current = stampOfDay(0);
    const objects = [...markedDumps(3), stored(layout.dump(current)), stored(layout.marker(current))];

    const doomed = planRetention(objects, 1, current, layout);

    expect(doomed.sort()).toEqual(
      [1, 2, 3].flatMap((day) => [layout.dump(stampOfDay(day)), layout.marker(stampOfDay(day))]).sort(),
    );
  });

  it("spares the current run's dump even without its marker, and a file that is not a run's", () => {
    const objects = [
      ...markedDumps(2),
      stored(layout.dump(stampOfDay(15))),
      stored(layout.dump("20260230T030000000Z")),
      stored(layout.dump("20261399T990000000Z")),
      stored(`${layout.db}notes.dump`),
      stored(`${layout.db}README`),
    ];

    const doomed = planRetention(objects, 14, stampOfDay(15), layout);

    expect(doomed).toEqual([]);
  });
});

describe("pickLatestBackup", () => {
  it("returns the newest marked dump, not a newer unmarked one", () => {
    const objects = [
      stored(layout.dump(stampOfDay(10))),
      stored(layout.marker(stampOfDay(10))),
      stored(layout.dump(stampOfDay(12))),
    ];

    expect(pickLatestBackup(objects, layout)).toEqual({
      stamp: stampOfDay(10),
      key: layout.dump(stampOfDay(10)),
    });
  });

  it("returns nothing when no dump has its marker", () => {
    expect(pickLatestBackup([stored(layout.dump(stampOfDay(12)))], layout)).toBeNull();
    expect(pickLatestBackup([], layout)).toBeNull();
  });

  it("returns the newest of several marked dumps", () => {
    expect(pickLatestBackup(markedDumps(3), layout)?.key).toBe(layout.dump(stampOfDay(3)));
  });
});

describe("backupStamp", () => {
  it("names a run in a form that sorts by date, to the millisecond", () => {
    const earlier = backupStamp(new Date(Date.UTC(2026, 11, 26, 3, 0, 0, 5)));
    const later = backupStamp(new Date(Date.UTC(2026, 11, 26, 3, 0, 0, 50)));
    expect(earlier).toBe("20261226T030000005Z");
    expect(earlier < later).toBe(true);
    expect(earlier < stampOfDay(27)).toBe(true);
  });
});
