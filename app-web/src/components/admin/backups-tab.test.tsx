import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { BackupsTab } from "./backups-tab.js";
import i18n from "../../i18n/index.js";
import { renderWithProviders } from "../../testing/render.js";

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => ({ to: vi.fn() }),
}));

type State = {
  configured: boolean;
  lastRun: Record<string, unknown> | null;
  keep: number;
  schedule: string;
};

const LAST_RUN = "2026-12-26T03:00:00.000Z";
const LAST_RUN_DATE = new Intl.DateTimeFormat("en", { dateStyle: "medium" }).format(
  new Date(LAST_RUN),
);

const CONFIGURED: State = {
  configured: true,
  lastRun: null,
  keep: 14,
  schedule: "0 3 * * 0",
};

/** Serves the backup state — or refuses it — and records nothing else. */
function mockState(state: Partial<State> | "error" = {}) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      if (input !== "/api/admin/backups") throw new Error(`unexpected request: ${input}`);
      if (state === "error") return { ok: false, status: 500, statusText: "Server error" };
      return { ok: true, status: 200, json: async () => ({ ...CONFIGURED, ...state }) };
    }),
  );
}

const tab = async (): Promise<HTMLElement> => {
  await vi.waitFor(() => expect(screen.getByRole("heading", { name: "Backups" })).toBeDefined());
  return screen.getByRole("heading", { name: "Backups" });
};

describe("BackupsTab", () => {
  beforeEach(() => {
    document.documentElement.lang = "en";
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it("says that backups are not configured, and still offers the download", async () => {
    mockState({ configured: false });
    renderWithProviders(<BackupsTab />);
    await tab();
    expect(await screen.findByText(/Backups are not configured/)).toBeDefined();
    // Nothing to show of a schedule that does not run.
    expect(screen.queryByText("Schedule")).toBeNull();
    expect(screen.getByRole("button", { name: "Download a database dump" })).toBeDefined();
  });

  it("says that no run happened yet", async () => {
    mockState();
    renderWithProviders(<BackupsTab />);
    await tab();
    expect(await screen.findByText("No backup has run yet.")).toBeDefined();
    expect(screen.getByText("0 3 * * 0, server time")).toBeDefined();
    expect(screen.getByText("14 dumps kept")).toBeDefined();
  });

  it("shows the date and the work of the last run when it completed", async () => {
    mockState({
      lastRun: {
        at: LAST_RUN,
        status: "ok",
        dbBytes: 38924,
        assetsCopied: 6,
        trashedDestroyed: 2,
        backupsPruned: 1,
      },
    });
    renderWithProviders(<BackupsTab />);
    await tab();
    expect(await screen.findByText(`${LAST_RUN_DATE} ·`)).toBeDefined();
    expect(screen.getByText("Completed")).toBeDefined();
    expect(screen.getByText("38 KB of database dumped · 6 images mirrored")).toBeDefined();
  });

  it("shows the date and the reason when the last run failed", async () => {
    mockState({
      lastRun: { at: LAST_RUN, status: "failed", error: "store unreachable" },
    });
    renderWithProviders(<BackupsTab />);
    await tab();
    expect(await screen.findByText(`${LAST_RUN_DATE} ·`)).toBeDefined();
    expect(screen.getByText("Failed")).toBeDefined();
    expect(screen.getByText("Reason: store unreachable")).toBeDefined();
  });

  it("reports a cleanup failure beside a completed backup", async () => {
    mockState({
      lastRun: {
        at: LAST_RUN,
        status: "ok",
        dbBytes: 38924,
        assetsCopied: 0,
        cleanupError: "trash purge: refused",
      },
    });
    renderWithProviders(<BackupsTab />);
    await tab();
    expect(await screen.findByText(`${LAST_RUN_DATE} ·`)).toBeDefined();
    expect(screen.getByText("Completed")).toBeDefined();
    expect(
      screen.getByText("The backup is complete, but a cleanup step failed: trash purge: refused"),
    ).toBeDefined();
  });

  it("reads a retention of zero as keeping every dump", async () => {
    mockState({ keep: 0 });
    renderWithProviders(<BackupsTab />);
    await tab();
    expect(await screen.findByText("Every dump is kept")).toBeDefined();
  });

  it("triggers the download", async () => {
    mockState();
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);
    renderWithProviders(<BackupsTab />);
    await tab();
    fireEvent.click(await screen.findByRole("button", { name: "Download a database dump" }));
    expect(click).toHaveBeenCalledOnce();
    const link = click.mock.instances[0] as unknown as HTMLAnchorElement;
    expect(link.getAttribute("href")).toBe("/api/admin/backups/database");
  });

  it("says when the state could not be read", async () => {
    mockState("error");
    renderWithProviders(<BackupsTab />);
    await tab();
    expect(await screen.findByRole("alert")).toMatchObject({
      textContent: "The backup state could not be read.",
    });
  });

  it("reads in French", async () => {
    await i18n.changeLanguage("fr");
    try {
      mockState({ lastRun: { at: LAST_RUN, status: "failed", error: "x" } });
      renderWithProviders(<BackupsTab />);
      expect(await screen.findByRole("heading", { name: "Sauvegardes" })).toBeDefined();
      expect(await screen.findByText("Motif : x")).toBeDefined();
      expect(
        screen.getByRole("button", { name: "Télécharger un dump de la base" }),
      ).toBeDefined();
    } finally {
      await i18n.changeLanguage("en");
    }
  });
});
