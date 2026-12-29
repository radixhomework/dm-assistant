import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BACKUPS_PATH,
  DATABASE_DOWNLOAD_PATH,
  downloadDatabase,
  fetchBackupState,
} from "./backups.js";
import { UnauthorizedError } from "./client.js";

const STATE = {
  configured: true,
  lastRun: {
    at: "2026-12-26T03:00:00.000Z",
    status: "ok",
    dbBytes: 38924,
    assetsCopied: 6,
    trashedDestroyed: 0,
    backupsPruned: 1,
  },
  keep: 14,
  schedule: "0 3 * * *",
};

describe("fetchBackupState", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("reads the admin endpoint and returns the state", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, status: 200, json: async () => STATE })),
    );

    expect(await fetchBackupState()).toEqual(STATE);
    const [path] = (fetch as ReturnType<typeof vi.fn>).mock.calls[0] as [string];
    expect(path).toBe(BACKUPS_PATH);
    expect(path).toBe("/api/admin/backups");
  });

  it("throws UnauthorizedError on a 401", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 401 })));
    await expect(fetchBackupState()).rejects.toBeInstanceOf(UnauthorizedError);
  });
});

describe("downloadDatabase", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it("navigates to the download endpoint, so the browser saves the attachment", () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    downloadDatabase();

    expect(click).toHaveBeenCalledOnce();
    const link = click.mock.instances[0] as unknown as HTMLAnchorElement;
    expect(link.getAttribute("href")).toBe(DATABASE_DOWNLOAD_PATH);
    expect(link.hasAttribute("download")).toBe(true);
    // Nothing is fetched: the browser streams the answer to disk.
    expect(fetchMock).not.toHaveBeenCalled();
    // The page is left as it was.
    expect(document.querySelectorAll("a")).toHaveLength(0);
  });
});
