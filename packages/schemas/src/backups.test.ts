import { describe, expect, it } from "vitest";
import { errorCodes } from "./error-codes.js";
import { backupOutcomeSchema, backupStateSchema, manualBackupSchema } from "./backups.js";

describe("backup schemas (on-demand-backup)", () => {
  it("lists the backup refusals once each", () => {
    for (const code of ["backup_download_failed", "backup_running", "backup_not_configured", "backup_not_found"]) {
      expect(errorCodes.filter((listed) => listed === code)).toHaveLength(1);
    }
  });

  it("parses the outcome of a scheduled run and of a manual one", () => {
    const scheduled = backupOutcomeSchema.parse({
      at: "2027-01-02T03:00:00.000Z",
      status: "ok",
      kind: "scheduled",
      archiveBytes: 38924,
      assetsArchived: 6,
      trashedDestroyed: 2,
      backupsPruned: 1,
    });
    const manual = backupOutcomeSchema.parse({
      at: "2027-01-02T10:00:00.000Z",
      status: "ok",
      kind: "manual",
      archiveBytes: 38924,
      assetsArchived: 6,
    });
    expect(scheduled.backupsPruned).toBe(1);
    expect(manual.backupsPruned).toBeUndefined();
  });

  it("still reads an outcome recorded before the two kinds existed", () => {
    const outcome = backupOutcomeSchema.parse({
      at: "2026-12-26T03:00:00.000Z",
      status: "ok",
      dbBytes: 38924,
      assetsCopied: 6,
    });
    expect(outcome.kind).toBeUndefined();
    expect(outcome).not.toHaveProperty("dbBytes");
  });

  it("refuses an outcome of neither kind", () => {
    expect(backupOutcomeSchema.safeParse({ at: "x", status: "ok", kind: "weekly" }).success).toBe(false);
  });

  it("refuses a manual backup whose state lacks what the state means", () => {
    expect(manualBackupSchema.safeParse({ stamp: "20270102T100000000Z", state: "ready" }).success).toBe(false);
    expect(
      manualBackupSchema.safeParse({ stamp: "20270102T100000000Z", state: "failed" }).success,
    ).toBe(false);
    expect(
      manualBackupSchema.safeParse({ stamp: "20270102T100000000Z", state: "running" }).success,
    ).toBe(true);
  });

  it("reads the state with the backups on demand, newest first as listed", () => {
    const state = backupStateSchema.parse({
      configured: true,
      lastRun: null,
      keep: 14,
      schedule: "0 3 * * *",
      manual: [
        { stamp: "20270102T100000000Z", state: "ready", size: 4096 },
        { stamp: "20270102T090000000Z", state: "failed", error: "pg_dump did not produce a dump" },
        { stamp: "20270102T110000000Z", state: "running" },
      ],
    });
    expect(state.manual.map((backup) => backup.state)).toEqual(["ready", "failed", "running"]);
  });
});
