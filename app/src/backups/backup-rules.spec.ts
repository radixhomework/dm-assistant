import { describe, expect, it } from "vitest";
import type { StoredObjectInfo } from "../assets/storage.service.js";
import { TRASH_PREFIX } from "../assets/trash.js";
import { pickLatestBackup, planRetention, planTrashPurge } from "./backup-rules.js";
import { BackupLayout, backupStamp } from "./layout.js";

/**
 * The decisions of a run as pure functions (on-demand-backup, task 3.4):
 * every case the specs of backups-and-restore name, on listings only.
 */
const layout = new BackupLayout("dm-assistant");

/** A backup dated the n-th day of December 2026, at 03:00 UTC. */
function stampOfDay(day: number): string {
  return backupStamp(new Date(Date.UTC(2026, 11, day, 3, 0, 0)));
}

const stored = (key: string, at = new Date(Date.UTC(2026, 11, 20))): StoredObjectInfo => ({
  key,
  lastModified: at,
});

/** `count` marked scheduled backups, from day 1. */
function markedBackups(count: number): StoredObjectInfo[] {
  const objects: StoredObjectInfo[] = [];
  for (let day = 1; day <= count; day += 1) {
    const stamp = stampOfDay(day);
    objects.push(stored(layout.archive("scheduled", stamp)), stored(layout.marker("scheduled", stamp)));
  }
  return objects;
}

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

  it("ignores a key that only starts like the trash area's", () => {
    expect(planTrashPurge([stored("trashcan/assets/x", new Date(0))], startedAt)).toEqual([]);
    expect(TRASH_PREFIX).toBe("trash/");
  });
});

describe("planRetention", () => {
  it("keeps the newest marked backups and deletes the surplus with its marker", () => {
    const doomed = planRetention(markedBackups(15), 14, stampOfDay(15), layout);

    expect(doomed.sort()).toEqual(
      [layout.archive("scheduled", stampOfDay(1)), layout.marker("scheduled", stampOfDay(1))].sort(),
    );
  });

  it("keeps every marked backup at zero", () => {
    expect(planRetention(markedBackups(15), 0, stampOfDay(15), layout)).toEqual([]);
  });

  it("deletes an unmarked backup newer than the marked ones, and keeps the marked ones", () => {
    const objects = [...markedBackups(3), stored(layout.archive("scheduled", stampOfDay(30)))];

    expect(planRetention(objects, 14, stampOfDay(3), layout)).toEqual([
      layout.archive("scheduled", stampOfDay(30)),
    ]);
  });

  it("keeps the current run's backup, present and marked when the retention runs", () => {
    const current = stampOfDay(15);
    const objects = [
      ...markedBackups(14),
      stored(layout.archive("scheduled", current)),
      stored(layout.marker("scheduled", current)),
    ];

    const doomed = planRetention(objects, 14, current, layout);

    expect(doomed).toEqual([
      layout.archive("scheduled", stampOfDay(1)),
      layout.marker("scheduled", stampOfDay(1)),
    ]);
  });

  it("never deletes the current run's marked backup, even dated before the others", () => {
    // The clock went back: the run just completed is stamped before
    // three backups that are in fact older, and one place is to be kept.
    const current = stampOfDay(0);
    const objects = [
      ...markedBackups(3),
      stored(layout.archive("scheduled", current)),
      stored(layout.marker("scheduled", current)),
    ];

    const doomed = planRetention(objects, 1, current, layout);

    expect(doomed.sort()).toEqual(
      [1, 2, 3]
        .flatMap((day) => [
          layout.archive("scheduled", stampOfDay(day)),
          layout.marker("scheduled", stampOfDay(day)),
        ])
        .sort(),
    );
  });

  it("spares the current run's backup even without its marker, and a file that is not a run's", () => {
    const objects = [
      ...markedBackups(2),
      stored(layout.archive("scheduled", stampOfDay(15))),
      stored(layout.archive("scheduled", "20260230T030000000Z")),
      stored(layout.archive("scheduled", "20261399T990000000Z")),
      stored(`${layout.scheduled}notes.tar`),
      stored(`${layout.scheduled}README`),
    ];

    expect(planRetention(objects, 14, stampOfDay(15), layout)).toEqual([]);
  });

  it("never makes a backup on demand a candidate, whatever its number or its marker", () => {
    // The retention is given the whole bucket's listing by mistake: the
    // scheduled directory alone is read.
    const manual = [
      stored(layout.archive("manual", stampOfDay(1))),
      stored(layout.marker("manual", stampOfDay(1))),
      stored(layout.archive("manual", stampOfDay(2))),
      stored(layout.failure("manual", stampOfDay(2))),
    ];

    const doomed = planRetention([...manual, ...markedBackups(3)], 1, stampOfDay(3), layout);

    expect(doomed.some((key) => key.startsWith(layout.manual))).toBe(false);
    expect(doomed.sort()).toEqual(
      [1, 2]
        .flatMap((day) => [
          layout.archive("scheduled", stampOfDay(day)),
          layout.marker("scheduled", stampOfDay(day)),
        ])
        .sort(),
    );
  });
});

describe("pickLatestBackup", () => {
  it("returns the newest marked backup, not a newer unmarked one", () => {
    const objects = [...markedBackups(2), stored(layout.archive("scheduled", stampOfDay(30)))];

    expect(pickLatestBackup(objects, layout)).toEqual({
      stamp: stampOfDay(2),
      key: layout.archive("scheduled", stampOfDay(2)),
    });
  });

  it("returns nothing when no backup has its marker", () => {
    expect(pickLatestBackup([stored(layout.archive("scheduled", stampOfDay(1)))], layout)).toBeNull();
  });

  it("returns the newest of several marked backups", () => {
    const latest = pickLatestBackup(markedBackups(3), layout);
    expect(latest?.stamp).toBe(stampOfDay(3));
  });

  it("never selects a backup on demand", () => {
    const objects = [
      stored(layout.archive("manual", stampOfDay(99))),
      stored(layout.marker("manual", stampOfDay(99))),
    ];

    expect(pickLatestBackup(objects, layout)).toBeNull();
  });
});
