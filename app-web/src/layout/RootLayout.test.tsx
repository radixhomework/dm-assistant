import { beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, focusManager, useQuery } from "@tanstack/react-query";
import { fireEvent, screen } from "@testing-library/react";
import { RootLayout } from "./RootLayout";
import { gapInventoryOptions, refreshGapInventory } from "../api/gaps.js";
import { renderWithProviders } from "../testing/render.js";
import { queryClient } from "../query-client.js";

// Mutable pathname the mocked router hook exposes; tests set it to
// simulate the current route.
const routerState: { pathname: string } = { pathname: "/" };

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@tanstack/react-router")>();
  return {
    ...actual,
    Outlet: () => <p>page content</p>,
    useNavigate: () => vi.fn(),
    Link: (props: {
      children?: React.ReactNode;
      to?: string;
      "aria-label"?: string;
      "aria-current"?: "page";
    }) => (
      // The href keeps the anchor's `link` role: the real TanStack Link
      // renders one.
      <a
        href="#"
        aria-label={props["aria-label"]}
        aria-current={props["aria-current"]}
      >
        {props.children}
      </a>
    ),
    useRouterState: (opts?: { select?: (s: unknown) => unknown }) =>
      opts?.select
        ? opts.select({ location: { pathname: routerState.pathname } })
        : { location: { pathname: routerState.pathname } },
  };
});

/** `pendingGaps` drives the header entry's count; a function lets a
 * test change it mid-flight to simulate a save. */
/** A page that shows the pending count the way the Lore page does. */
function CountReader() {
  useQuery(gapInventoryOptions);
  return null;
}

function mockSession(
  role: "admin" | "dm" | null,
  pendingGaps: number | (() => number | "error" | Promise<number>) = 0,
  reviewCounts:
    | { proposals: number; annotations: number }
    | (() => { proposals: number; annotations: number } | "error") = { proposals: 0, annotations: 0 },
) {
  const gapCount =
    typeof pendingGaps === "function" ? pendingGaps : () => pendingGaps;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      if (input === "/api/gaps") {
        const markerCount = await gapCount();
        if (markerCount === "error") {
          return {
            ok: false,
            status: 500,
            json: async () => ({ error: "server_error" }),
          };
        }
        return {
          ok: true,
          json: async () => ({ records: [], recordCount: 0, markerCount }),
        };
      }
      if (input === "/api/review/counts") {
        const counts = typeof reviewCounts === "function" ? await reviewCounts() : reviewCounts;
        if (counts === "error") {
          return { ok: false, status: 500, json: async () => ({ message: "server_error" }) };
        }
        return { ok: true, json: async () => counts };
      }
      if (input === "/api/auth/me") {
        return {
          ok: true,
          json: async () =>
            role === null
              ? undefined
              : { id: "1", email: "a@b.c", displayName: "DM", role },
        };
      }
      if (input === "/api/records/war-of-embers") {
        return {
          ok: true,
          json: async () => ({
            slug: "war-of-embers",
            type: "campaign",
            perimeter: "campaign",
            title: "War of Embers",
            tags: [],
            fields: {},
            tracking: {
              slug: "war-of-embers",
              status: "not_played",
              children: [
                {
                  slug: "chapter-one",
                  title: "Chapter One",
                  status: "not_played",
                },
              ],
            },
          }),
        };
      }
      if (input === "/api/records/chapter-one") {
        return {
          ok: true,
          json: async () => ({
            slug: "chapter-one",
            type: "chapter",
            perimeter: "campaign",
            title: "Chapter One",
            tags: [],
            fields: {},
            campaign: { slug: "war-of-embers", title: "War of Embers" },
          }),
        };
      }
      return { ok: true, status: 204, json: async () => ({}) };
    }),
  );
}

describe("RootLayout navigation", () => {
  beforeEach(() => {
    document.documentElement.lang = "en";
    routerState.pathname = "/";
    queryClient.clear();
  });

  it("shows the three sections for an admin", async () => {
    mockSession("admin");
    renderWithProviders(<RootLayout />);
    expect(screen.getAllByText("Lore").length).toBeGreaterThan(0);
    expect(screen.getByText("Campaigns")).toBeDefined();
    await vi.waitFor(() => expect(screen.getByText("Admin")).toBeDefined());
    expect(screen.getByRole("button", { name: "Log out" })).toBeDefined();
    expect(screen.getByText("page content")).toBeDefined();
  });

  it("reduces the header utilities to icons with their accessible names", async () => {
    mockSession("admin");
    routerState.pathname = "/search";
    renderWithProviders(<RootLayout />);
    await vi.waitFor(() => {
      // Search sits in the utility group, icon-only.
      expect(screen.getByRole("link", { name: "Search" })).toBeDefined();
      // The images entry (the standalone asset manager) is icon-only
      // too, on every page.
      expect(screen.getByRole("link", { name: "Images" })).toBeDefined();
      // The stub Link renders "#" for any `to`; the route is covered by
      // the router itself — here the entry and its state matter.
      expect(
        screen.getByRole("link", { name: "Images" }).getAttribute("href"),
      ).toBe("#");
      // The account icon keeps its accessible name without the text.
      expect(screen.getByRole("link", { name: "My account" })).toBeDefined();
      expect(screen.getByRole("button", { name: "Log out" })).toBeDefined();
      expect(screen.queryByText("DM")).toBeNull();
    });
  });

  it("marks the images entry, not the Lore section, as current on the assets page", async () => {
    mockSession("admin");
    routerState.pathname = "/assets";
    renderWithProviders(<RootLayout />);
    await vi.waitFor(() => {
      expect(
        screen
          .getByRole("link", { name: "Images" })
          .getAttribute("aria-current"),
      ).toBe("page");
    });
    // The assets page is a shell page: no Lore section highlighted, no
    // records sidebar.
    expect(
      screen.getByRole("link", { name: "Lore" }).getAttribute("aria-current"),
    ).toBeNull();
    expect(screen.queryByRole("navigation", { name: "Records" })).toBeNull();
  });

  it("shows the gap inventory entry in the header with the pending count", async () => {
    mockSession("admin", 3);
    renderWithProviders(<RootLayout />);
    const entry = await screen.findByRole("link", { name: "3 pending gaps" });
    // The count reads as a badge beside the icon, not as a second name.
    expect(entry.textContent).toBe("3");
  });

  it("keeps the header gap entry quiet when nothing is pending", async () => {
    mockSession("admin", 0);
    renderWithProviders(<RootLayout />);
    const entry = await screen.findByRole("link", { name: "To be specified" });
    expect(entry.textContent).toBe("");
  });

  it("hides the previous header gap count until the refresh returns a new count", async () => {
    let pending: number | Promise<number> = 2;
    mockSession("admin", () => pending);
    const client = new QueryClient();
    renderWithProviders(<RootLayout />, { client });
    await screen.findByRole("link", { name: "2 pending gaps" });
    // A page mounted later (the Lore page) reads the same count without
    // a request of its own: the header's count does not blink.
    const fetchCalls = vi.mocked(fetch).mock.calls.length;
    const page = renderWithProviders(<CountReader />, { client });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(vi.mocked(fetch).mock.calls.length).toBe(fetchCalls);
    expect(
      screen.getByRole("link", { name: "2 pending gaps" }).textContent,
    ).toBe("2");
    page.unmount();
    // The DM resolves a marker and saves: the save invalidates the
    // inventory, the header refetches without a page reload.
    let resolveCount!: (count: number) => void;
    pending = new Promise<number>((resolve) => {
      resolveCount = resolve;
    });
    refreshGapInventory(client);
    const entry = await screen.findByRole("link", { name: "To be specified" });
    expect(entry.textContent).toBe("");
    resolveCount(1);
    expect(
      (await screen.findByRole("link", { name: "1 pending gap" })).textContent,
    ).toBe("1");
  });

  it("hides the header gap count when the refresh fails", async () => {
    let failing = false;
    mockSession("admin", () => (failing ? "error" : 2));
    const client = new QueryClient();
    renderWithProviders(<RootLayout />, { client });
    await screen.findByRole("link", { name: "2 pending gaps" });
    // A save triggers a refresh that fails: the previous count is no
    // longer known to be true, so the entry shows no number.
    failing = true;
    await client.invalidateQueries({ queryKey: ["gaps"] });
    await vi.waitFor(() =>
      expect(
        screen.getByRole("link", { name: "To be specified" }).textContent,
      ).toBe(""),
    );
  });

  it("shows the review entry with the number of items awaiting review", async () => {
    mockSession("admin", 0, { proposals: 2, annotations: 1 });
    renderWithProviders(<RootLayout />);
    const entry = await screen.findByRole("link", { name: "3 items to review" });
    expect(entry.textContent).toBe("3");
  });

  it("keeps the review entry quiet when nothing awaits review", async () => {
    mockSession("admin");
    renderWithProviders(<RootLayout />);
    const entry = await screen.findByRole("link", { name: "Review" });
    expect(entry.textContent).toBe("");
  });

  it("hides the review count while its refresh is in flight or has failed", async () => {
    const counts: { proposals: number; annotations: number } = { proposals: 2, annotations: 0 };
    let failing = false;
    mockSession("admin", 0, () => (failing ? "error" : counts));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderWithProviders(<RootLayout />, { client });
    await screen.findByRole("link", { name: "2 items to review" });
    // A decision on another page invalidates the counts: the entry
    // stays reachable and shows no number until the refresh answers.
    failing = true;
    await client.invalidateQueries({ queryKey: ["review"] });
    await vi.waitFor(() =>
      expect(screen.getByRole("link", { name: "Review" }).textContent).toBe(""),
    );
  });

  it("refetches the review count when the window regains focus", async () => {
    let counts: { proposals: number; annotations: number } = { proposals: 1, annotations: 0 };
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    mockSession("admin", 0, () => counts);
    const client = new QueryClient();
    renderWithProviders(<RootLayout />, { client });
    await screen.findByRole("link", { name: "1 item to review" });
    // A harness created a proposal while the window was unfocused.
    counts = { proposals: 2, annotations: 1 };
    const countCalls = () =>
      vi.mocked(fetch).mock.calls.filter(([input]) => input === "/api/review/counts").length;
    const before = countCalls();
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    const entry = await screen.findByRole("link", { name: "3 items to review" });
    expect(entry.textContent).toBe("3");
    expect(countCalls()).toBe(before + 1);
  });

  it("marks the review entry as current on the review page and shows no sidebar there", async () => {
    mockSession("admin", 0, { proposals: 1, annotations: 0 });
    routerState.pathname = "/review";
    renderWithProviders(<RootLayout />);
    const entry = await screen.findByRole("link", { name: "1 item to review" });
    expect(entry.getAttribute("aria-current")).toBe("page");
    expect(screen.queryByRole("navigation", { name: "Records" })).toBeNull();
  });

  it("marks the inventory entry, not the Lore section, as current on the inventory page", async () => {
    mockSession("admin", 2);
    routerState.pathname = "/gaps";
    renderWithProviders(<RootLayout />);
    const entry = await screen.findByRole("link", { name: "2 pending gaps" });
    expect(entry.getAttribute("aria-current")).toBe("page");
    expect(
      screen.getByRole("link", { name: "Lore" }).getAttribute("aria-current"),
    ).toBeNull();
  });

  it("marks the account entry as current on the account page", async () => {
    mockSession("admin");
    routerState.pathname = "/account";
    renderWithProviders(<RootLayout />);
    const account = await screen.findByRole("link", { name: "My account" });
    expect(account.getAttribute("aria-current")).toBe("page");
    expect(
      screen.getByRole("link", { name: "Search" }).getAttribute("aria-current"),
    ).toBeNull();
  });

  it("hides the Admin section for a dm", () => {
    mockSession("dm");
    renderWithProviders(<RootLayout />);
    expect(screen.getAllByText("Lore").length).toBeGreaterThan(0);
    expect(screen.queryByText("Admin")).toBeNull();
  });

  it("renders the records sidebar on the Lore page", async () => {
    mockSession("admin");
    routerState.pathname = "/lore";
    renderWithProviders(<RootLayout />);
    await vi.waitFor(() =>
      expect(screen.getByRole("navigation", { name: "Records" })).toBeDefined(),
    );
    // Category headers exist and start collapsed (no record entries).
    expect(screen.getByRole("button", { name: /Places/ })).toBeDefined();
    expect(screen.getByRole("button", { name: /Monsters/ })).toBeDefined();
    expect(screen.queryByRole("link", { name: "City of Glass" })).toBeNull();
  });

  it("spans the window with its header and centres the content at 1000 px", async () => {
    mockSession("admin");
    routerState.pathname = "/account";
    renderWithProviders(<RootLayout />);
    await vi.waitFor(() => expect(screen.getByRole("banner")).toBeDefined());

    // The header's container is no longer capped: the bar reaches both
    // edges of the window.
    const headerContainer = screen.getByRole("banner")
      .firstElementChild as HTMLElement;
    expect(headerContainer.className).not.toMatch(/max-w-/);
    expect(headerContainer.className).toMatch(/w-full/);

    // The content is limited to 1000 px and centred. Without a sidebar
    // the row keeps its cap at every width and the content centres in
    // the window alone (the fluid split and the pinned sidebar are for
    // pages with a sidebar).
    const main = screen.getByRole("main");
    expect(main.className).toMatch(/wide:max-w-\[1000px\]/);
    expect(main.className).not.toMatch(/wide:ml-/);
    const row = main.parentElement as HTMLElement;
    expect(row.className).toMatch(/(?<!wide:)max-w-\[1000px\]/);
  });

  it("pins the sidebar against the left edge from 1280 px", async () => {
    mockSession("admin");
    routerState.pathname = "/lore";
    renderWithProviders(<RootLayout />);
    const aside = (
      await screen.findByRole("navigation", { name: "Records" })
    ).closest("aside");
    expect(aside).not.toBeNull();
    const classes = aside!.className;
    // 20 % of the window from `md` up to the `wide` breakpoint
    // (1280 px); 280 px and pinned out of the flow from `wide`.
    // It is a custom variant (a fixed 1280 px query): Tailwind sorts
    // its rules after the `md` ones, where an arbitrary px value would
    // sort first and lose to `md:static`.
    expect(classes).toMatch(/wide:absolute/);
    // Self-sufficient from `wide`: `md` is in rem and starts above
    // 1280 px on a very large initial font size, so the pinned sidebar
    // shows on its own there, and the drawer's toggle and overlay go.
    expect(classes).toMatch(/wide:flex/);
    expect(classes).toMatch(/wide:left-0/);
    expect(classes).toMatch(/wide:w-\[280px\]/);
    expect(classes).not.toMatch(/xl:/);
    expect(classes).toMatch(/md:w-\[20%\]/);
    expect(classes).not.toMatch(/md:w-\[280px\]/);
    expect(classes).toMatch(/md:shrink-0/);
    expect(classes).toMatch(/md:static/);

    // The row that holds the sidebar and the content carries no cap:
    // below `wide` it spans the window and the sidebar takes 20 % of it;
    // the `wide` variants centre the pinned layout's content.
    const row = aside!.parentElement as HTMLElement;
    expect(row.className).not.toMatch(/max-w-\[1000px\]/);
    expect(row.className).toMatch(/wide:max-w-none/);

    // From `wide` the content is centred in the window but never under
    // the pinned sidebar: on a window narrower than 1560 px (280 + 1000
    // + 280) its left margin is the sidebar's width.
    const main = row.querySelector("main") as HTMLElement;
    expect(main.className).toMatch(/wide:ml-\[max\(280px,/);
    expect(main.className).toMatch(/wide:mr-auto/);
  });

  it("toggles the narrow-screen drawer with the header button", async () => {
    mockSession("admin");
    routerState.pathname = "/lore";
    renderWithProviders(<RootLayout />);
    await vi.waitFor(() =>
      expect(screen.getByRole("button", { name: "Records" })).toBeDefined(),
    );
    const toggle = screen.getByRole("button", { name: "Records" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    // The drawer shows its close button while open.
    expect(screen.getByRole("button", { name: "Close" })).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
  });

  it("hides the sidebar on Admin, Account, the inventory, the assets page and the campaign list", () => {
    mockSession("admin");
    for (const path of [
      "/",
      "/home",
      "/admin",
      "/account",
      "/campaigns",
      "/calendar",
      "/search",
      "/gaps",
      "/audit",
      "/review",
      "/attribution",
      "/assets",
    ]) {
      routerState.pathname = path;
      renderWithProviders(<RootLayout />);
      expect(screen.queryByRole("navigation", { name: "Records" })).toBeNull();
      // Remove the rendered tree before the next path renders.
      while (document.body.firstChild) {
        document.body.removeChild(document.body.firstChild);
      }
    }
  });

  it("shows the campaign tree on a campaign view page", async () => {
    mockSession("admin");
    routerState.pathname = "/campaigns/war-of-embers";
    renderWithProviders(<RootLayout />);
    await vi.waitFor(() =>
      expect(screen.getByText("War of Embers")).toBeDefined(),
    );
    expect(screen.getByText("Chapter One")).toBeDefined();
  });

  it("shows the campaign tree on a chapter page", async () => {
    mockSession("admin");
    // The sidebar mode resolves from the URL shape alone: the chapter
    // hierarchy path carries the campaign id.
    routerState.pathname = "/campaigns/war-of-embers/chapter-one";
    renderWithProviders(<RootLayout />);
    await vi.waitFor(() =>
      expect(screen.getByText("War of Embers")).toBeDefined(),
    );
    expect(screen.getByText("Chapter One")).toBeDefined();
  });
});
