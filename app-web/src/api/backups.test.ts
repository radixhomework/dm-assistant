import { afterEach, describe, expect, it, vi } from "vitest";
import { BACKUPS_PATH, deleteBackup, downloadBackup, fetchBackupState, startBackup } from "./backups.js";
import { ApiError, UnauthorizedError } from "./client.js";

const STAMP = "20270102T100000000Z";
const ON_DEMAND = `${BACKUPS_PATH}/manual`;

const STATE = {
  configured: true,
  lastRun: {
    at: "2026-12-26T03:00:00.000Z",
    status: "ok",
    kind: "scheduled",
    archiveBytes: 38924,
    assetsArchived: 6,
    trashedDestroyed: 0,
    backupsPruned: 1,
  },
  keep: 14,
  schedule: "0 3 * * *",
  manual: [{ stamp: STAMP, state: "ready", size: 38924 }],
};

const fetchMock = (answer: unknown): ReturnType<typeof vi.fn> => {
  const mock = vi.fn(async () => answer);
  vi.stubGlobal("fetch", mock);
  return mock;
};

describe("the backups client (on-demand-backup, task 6.1)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it("reads the state from the admin endpoint", async () => {
    const fetch = fetchMock({ ok: true, status: 200, json: async () => STATE });

    expect(await fetchBackupState()).toEqual(STATE);
    const [path] = fetch.mock.calls[0] as [string];
    expect(path).toBe("/api/admin/backups");
  });

  it("throws UnauthorizedError on a 401", async () => {
    fetchMock({ ok: false, status: 401 });
    await expect(fetchBackupState()).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it("starts a backup on demand with a POST, and hands back its stamp", async () => {
    const fetch = fetchMock({ ok: true, status: 202, json: async () => ({ stamp: STAMP }) });

    expect(await startBackup()).toEqual({ stamp: STAMP });
    const [path, options] = fetch.mock.calls[0] as [string, RequestInit];
    expect(path).toBe(ON_DEMAND);
    expect(options.method).toBe("POST");
  });

  it("carries the refusal of a start the service already runs", async () => {
    fetchMock({
      ok: false,
      status: 409,
      statusText: "Conflict",
      json: async () => ({ code: "backup_running", message: "backup_running" }),
    });

    await expect(startBackup()).rejects.toMatchObject({ code: "backup_running" });
    await expect(startBackup()).rejects.toBeInstanceOf(ApiError);
  });

  it("deletes a backup on demand by its stamp", async () => {
    const fetch = fetchMock({ ok: true, status: 204 });

    await expect(deleteBackup(STAMP)).resolves.toBeUndefined();
    const [path, options] = fetch.mock.calls[0] as [string, RequestInit];
    expect(path).toBe(`${ON_DEMAND}/${STAMP}`);
    expect(options.method).toBe("DELETE");
  });

  it("navigates to the download of the named backup, so the browser saves the attachment", () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    const fetch = fetchMock(vi.fn());

    downloadBackup(STAMP);

    expect(click).toHaveBeenCalledOnce();
    const link = click.mock.instances[0] as unknown as HTMLAnchorElement;
    expect(link.getAttribute("href")).toBe(`${ON_DEMAND}/${STAMP}`);
    expect(link.hasAttribute("download")).toBe(true);
    // Nothing is fetched: the browser streams the answer to disk.
    expect(fetch).not.toHaveBeenCalled();
    // The page is left as it was.
    expect(document.querySelectorAll("a")).toHaveLength(0);
  });
});
