import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { BackupsTab } from "./backups-tab.js";
import i18n from "../../i18n/index.js";
import { renderWithProviders } from "../../testing/render.js";

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => ({ to: vi.fn() }),
}));

type Manual = { stamp: string; state: "running" | "ready" | "failed"; size?: number; error?: string };
type State = {
  configured: boolean;
  lastRun: Record<string, unknown> | null;
  keep: number;
  schedule: string;
  manual: Manual[];
};

const LAST_RUN = "2026-12-26T03:00:00.000Z";
const date = (iso: string): string =>
  new Intl.DateTimeFormat("en", { dateStyle: "medium" }).format(new Date(iso));
const READY: Manual = { stamp: "20270102T100000000Z", state: "ready", size: 38924 };
const RUNNING: Manual = { stamp: "20270102T110000000Z", state: "running" };
const FAILED: Manual = { stamp: "20270102T090000000Z", state: "failed", error: "pg_dump did not produce a dump" };

const CONFIGURED: State = {
  configured: true,
  lastRun: null,
  keep: 14,
  schedule: "0 3 * * 0",
  manual: [],
};

/**
 * Serves the backup state — or refuses it — and answers the two actions
 * with `start` and `remove`; records every request it had.
 */
function mockApi(
  state: Partial<State> | "error" = {},
  actions: { start?: Answer; remove?: Answer } = {},
) {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, options?: RequestInit) => {
      const method = options?.method ?? "GET";
      calls.push(`${method} ${input}`);
      if (input === "/api/admin/backups" && method === "GET") {
        if (state === "error") return { ok: false, status: 500, statusText: "Server error" };
        return { ok: true, status: 200, json: async () => ({ ...CONFIGURED, ...state }) };
      }
      if (input === "/api/admin/backups/manual" && method === "POST") {
        if (actions.start !== undefined) return actions.start;
        return { ok: true, status: 202, json: async () => ({ stamp: "20270102T120000000Z" }) };
      }
      if (input === "/api/admin/backups/manual/20270102T100000000Z" && method === "DELETE") {
        if (actions.remove !== undefined) return actions.remove;
        return { ok: true, status: 204 };
      }
      throw new Error(`unexpected request: ${method} ${input}`);
    }),
  );
  return calls;
}

interface Answer {
  ok: boolean;
  status: number;
  statusText: string;
  json?: () => Promise<unknown>;
}

const refused = (status: number, code: string): Answer => ({
  ok: false,
  status,
  statusText: "Refused",
  json: async () => ({ code, message: code }),
});

const startButton = (): HTMLButtonElement =>
  screen.getByRole("button", { name: "Back up now" }) as HTMLButtonElement;

describe("BackupsTab", () => {
  beforeEach(() => {
    document.documentElement.lang = "en";
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  describe("the scheduled half", () => {
    it("says that backups are not configured, and offers no start", async () => {
      mockApi({ configured: false });
      renderWithProviders(<BackupsTab />);
      await screen.findByRole("heading", { name: "Backups" });
      expect(await screen.findByText(/Backups are not configured/)).toBeDefined();
      // Nothing to show of a schedule that does not run.
      expect(screen.queryByText("Schedule")).toBeNull();
      expect(screen.getByText("Backups on demand")).toBeDefined();
      expect(startButton().disabled).toBe(true);
    });

    it("says that no scheduled run happened yet", async () => {
      mockApi();
      renderWithProviders(<BackupsTab />);
      expect(await screen.findByText("No scheduled backup has run yet.")).toBeDefined();
      expect(screen.getByText("0 3 * * 0, server time")).toBeDefined();
      expect(screen.getByText("14 backups kept")).toBeDefined();
    });

    it("shows the date and the work of the last scheduled run when it completed", async () => {
      mockApi({
        lastRun: { at: LAST_RUN, status: "ok", kind: "scheduled", archiveBytes: 38924, assetsArchived: 6 },
      });
      renderWithProviders(<BackupsTab />);
      expect(await screen.findByText(new RegExp(date(LAST_RUN)))).toBeDefined();
      expect(screen.getByText("Completed")).toBeDefined();
      expect(screen.getByText(/38 KB archived · 6 images included/)).toBeDefined();
    });

    it("shows the date and the reason when the last scheduled run failed", async () => {
      mockApi({ lastRun: { at: LAST_RUN, status: "failed", error: "store unreachable" } });
      renderWithProviders(<BackupsTab />);
      expect(await screen.findByText(new RegExp(date(LAST_RUN)))).toBeDefined();
      expect(screen.getByText("Failed")).toBeDefined();
      expect(screen.getByText("Reason: store unreachable")).toBeDefined();
    });

    it("reports a cleanup failure beside a completed backup", async () => {
      mockApi({ lastRun: { at: LAST_RUN, status: "ok", cleanupError: "trash purge: refused" } });
      renderWithProviders(<BackupsTab />);
      expect(await screen.findByText("The backup is complete, but a cleanup step failed: trash purge: refused")).toBeDefined();
    });

    it("reads a retention of zero as keeping every backup", async () => {
      mockApi({ keep: 0 });
      renderWithProviders(<BackupsTab />);
      expect(await screen.findByText("Every backup is kept")).toBeDefined();
    });

    it("says when the state could not be read", async () => {
      mockApi("error");
      renderWithProviders(<BackupsTab />);
      expect(await screen.findByRole("alert")).toMatchObject({ textContent: "The backup state could not be read." });
    });
  });

  describe("the backups on demand", () => {
    it("teaches the section when none exists, and starts one on request", async () => {
      const calls = mockApi();
      renderWithProviders(<BackupsTab />);
      expect(await screen.findByText("No backup on demand yet.")).toBeDefined();
      expect(screen.getByText(/undo an upgrade that went wrong/)).toBeDefined();

      fireEvent.click(startButton());

      await vi.waitFor(() => expect(calls).toContain("POST /api/admin/backups/manual"));
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("refuses to start while a backup runs, and says so on the button", async () => {
      const calls = mockApi({ manual: [RUNNING] });
      renderWithProviders(<BackupsTab />);
      expect(await screen.findByText("Running")).toBeDefined();
      const button = screen.getByRole("button", { name: "Backing up…" }) as HTMLButtonElement;
      expect(button.disabled).toBe(true);
      fireEvent.click(button);
      expect(calls.filter((call) => call.startsWith("POST"))).toEqual([]);
    });

    it("shows the reason the service refused a start", async () => {
      mockApi({}, { start: refused(409, "backup_running") });
      renderWithProviders(<BackupsTab />);
      fireEvent.click(await screen.findByRole("button", { name: "Back up now" }));

      expect((await screen.findByRole("alert")).textContent).toMatch(/^A backup is already running\./);
    });

    it("shows a line of its own when the refusal is one the catalogs do not know", async () => {
      mockApi({}, { start: refused(500, "something_else") });
      renderWithProviders(<BackupsTab />);
      fireEvent.click(await screen.findByRole("button", { name: "Back up now" }));

      expect((await screen.findByRole("alert")).textContent).toMatch(/^The action could not be completed\./);
    });

    it("lists a ready backup with its date and size, and downloads it on request", async () => {
      const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
      mockApi({ manual: [READY] });
      renderWithProviders(<BackupsTab />);

      expect(await screen.findByText(new RegExp(date("2027-01-02T10:00:00.000Z")))).toBeDefined();
      expect(screen.getByText(/38 KB · Ready/)).toBeDefined();
      fireEvent.click(screen.getByRole("button", { name: "Download" }));

      expect(click).toHaveBeenCalledOnce();
      const link = click.mock.instances[0] as unknown as HTMLAnchorElement;
      expect(link.getAttribute("href")).toBe("/api/admin/backups/manual/20270102T100000000Z");
    });

    it("lists a failed backup with its reason: no download, a deletion", async () => {
      mockApi({ manual: [FAILED] });
      renderWithProviders(<BackupsTab />);

      expect(await screen.findByText(/Failed/)).toBeDefined();
      expect(screen.getByText("Reason: pg_dump did not produce a dump")).toBeDefined();
      expect(screen.queryByRole("button", { name: "Download" })).toBeNull();
      expect(screen.getByRole("button", { name: "Delete" })).toBeDefined();
    });

    it("deletes nothing until the administrator confirms, then deletes that backup", async () => {
      const calls = mockApi({ manual: [READY] });
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
      renderWithProviders(<BackupsTab />);
      fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
      expect(confirm).toHaveBeenCalledWith(
        "Delete this backup from the backup store? This cannot be undone.",
      );
      expect(calls.filter((call) => call.startsWith("DELETE"))).toEqual([]);

      confirm.mockReturnValue(true);
      fireEvent.click(screen.getByRole("button", { name: "Delete" }));
      await vi.waitFor(() => expect(calls).toContain("DELETE /api/admin/backups/manual/20270102T100000000Z"));
      confirm.mockRestore();
    });

    it("shows the reason a deletion was refused", async () => {
      mockApi({ manual: [READY] }, { remove: refused(404, "backup_not_found") });
      vi.spyOn(window, "confirm").mockReturnValue(true);
      renderWithProviders(<BackupsTab />);
      fireEvent.click(await screen.findByRole("button", { name: "Delete" }));

      expect((await screen.findByRole("alert")).textContent).toBe(
        "This backup does not exist on the backup store.",
      );
    });
  });

  it("reads in French", async () => {
    await i18n.changeLanguage("fr");
    try {
      mockApi({ manual: [READY, FAILED] });
      renderWithProviders(<BackupsTab />);
      expect(await screen.findByRole("heading", { name: "Sauvegardes" })).toBeDefined();
      expect(await screen.findByRole("heading", { name: "Sauvegardes à la demande" })).toBeDefined();
      expect(await screen.findByText("Motif : pg_dump did not produce a dump")).toBeDefined();
      expect(screen.getByRole("button", { name: "Sauvegarder maintenant" })).toBeDefined();
      expect(screen.getByRole("button", { name: "Télécharger" })).toBeDefined();
      // One per backup that can be deleted: the ready one and the failed one.
      expect(screen.getAllByRole("button", { name: "Supprimer" })).toHaveLength(2);
    } finally {
      await i18n.changeLanguage("en");
    }
  });
});
