import { beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, focusManager, useQuery } from "@tanstack/react-query";
import { gapInventoryOptions } from "../api/gaps.js";
import { fireEvent, screen, within } from "@testing-library/react";
import { ReviewPage } from "./ReviewPage";
import { renderWithProviders } from "../testing/render.js";
import { formatDate } from "../i18n/format.js";
import i18n from "../i18n/index.js";
import { reviewAnnotation, reviewProposal } from "../testing/review-fixtures.js";

const t = (key: string) => i18n.t(key);
const enDate = (iso: string) => formatDate(iso, "en");

const h = vi.hoisted(() => ({ navigate: vi.fn() }));

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => h.navigate,
  Link: (props: Record<string, unknown>) => (
    <a href="#">{props.children as React.ReactNode}</a>
  ),
}));

const ACCEPT = "/api/review/proposals/20000000-0000-4000-8000-000000000001/accept";

type Answers = Record<string, { status?: number; body: unknown }>;

let answers: Answers;
let calls: string[];

/** `answers` maps a route to its answer; a POST without one answers 204. */
function stubFetch() {
  calls = [];
  vi.stubGlobal("confirm", vi.fn(() => true));
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const path = String(input);
      calls.push((init?.method ?? "GET") + " " + path);
      if (init?.method === "POST") {
        const answer = answers[path];
        return answer
          ? { ok: false, status: answer.status ?? 400, json: async () => answer.body }
          : { ok: true, status: 204, json: async () => undefined };
      }
      const answer = answers[path] ?? { body: defaultBody(path) };
      if ("status" in answer && answer.status !== undefined) {
        return { ok: false, status: answer.status, json: async () => ({ message: "boom" }) };
      }
      return { ok: true, json: async () => answer.body };
    }),
  );
}

function defaultBody(path: string): unknown {
  if (path === "/api/auth/me") {
    return { id: "1", email: "a@b.c", displayName: "DM", role: "admin" };
  }
  if (path === "/api/review?state=pending" || path === "/api/review?state=decided") {
    return { proposals: [], annotations: [] };
  }
  if (path.startsWith("/api/records/")) {
    return { slug: "waterdeep", type: "places", perimeter: "world" };
  }
  return {};
}

/** The page's own status line — the record links show a transient
 * status of their own while their route resolves. */
const statusLine = () => (document.querySelector("output") as HTMLElement).textContent;

/** A view that reads the gap count the way the header does. */
function GapCountReader() {
  useQuery(gapInventoryOptions);
  return null;
}

const PENDING = { proposals: [reviewProposal()], annotations: [reviewAnnotation()] };

describe("ReviewPage", () => {
  beforeEach(() => {
    answers = {};
    h.navigate.mockClear();
    stubFetch();
  });

  it("shows a proposal as a change and an annotation as a message, the most recent first", async () => {
    answers["/api/review?state=pending"] = { body: PENDING };
    renderWithProviders(<ReviewPage />);
    const change = await screen.findByRole("table");
    expect(within(change).getByRole("rowheader", { name: "Population" })).toBeDefined();
    expect(within(change).getByText("120000")).toBeDefined();
    expect(within(change).getByText("125000")).toBeDefined();
    expect(
      screen.getByText("The description contradicts the nations record."),
    ).toBeDefined();
    expect(
      screen.getByText(
        "The population figure differs from the one in the nations record.",
      ),
    ).toBeDefined();
    expect((await screen.findByRole("status")).textContent).toBe("2 items await a decision.");
    await screen.findAllByRole("link", { name: "Waterdeep" });
    // Two links to the record: one per item.
    expect(screen.getAllByRole("link", { name: "Waterdeep" })).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Accept the proposal on Waterdeep" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Resolve the annotation on Waterdeep" })).toBeDefined();
  });

  it("offers no action on several items at once", async () => {
    const other = reviewProposal({
      id: "20000000-0000-4000-8000-000000000003",
      record: {
        id: "10000000-0000-4000-8000-000000000002",
        slug: "neverwinter",
        title: "Neverwinter",
        type: "places",
        perimeter: "world",
      },
      current: { title: "Neverwinter", tags: [], fields: { population: 23000 } },
    });
    answers["/api/review?state=pending"] = {
      body: { proposals: [reviewProposal(), other], annotations: [] },
    };
    renderWithProviders(<ReviewPage />);
    await screen.findAllByRole("table");
    // One decision per item, two items: nothing decides "all".
    expect(screen.getAllByRole("button", { name: /^Accept the proposal on / })).toHaveLength(2);
    expect(screen.queryByRole("button", { name: /all|every/i })).toBeNull();
  });

  it("opens the history with the outcome, the decider and the date, and no action", async () => {
    const decidedAt = "2026-12-19T09:00:00.000Z";
    const resolvedAt = "2026-12-19T09:30:00.000Z";
    const dates = new Intl.DateTimeFormat("en", { dateStyle: "medium" });
    answers["/api/review?state=decided"] = {
      body: {
        proposals: [
          reviewProposal({
            status: "rejected",
            decidedAt,
            decidedBy: { id: "30000000-0000-4000-8000-000000000002", displayName: "Ada" },
          }),
        ],
        annotations: [reviewAnnotation({ resolvedAt })],
      },
    };
    renderWithProviders(<ReviewPage />);
    await vi.waitFor(() => expect(screen.getByRole("status")).toBeDefined());
    fireEvent.click(screen.getByRole("button", { name: "History" }));
    expect(
      await screen.findByText(`Rejected on ${enDate("2026-12-19T09:00:00.000Z")} by Ada`),
    ).toBeDefined();
    expect(screen.getByText(`Resolved on ${enDate("2026-12-19T09:30:00.000Z")}`)).toBeDefined();
    expect(statusLine()).toBe("2 decided items.");
    expect(screen.getByRole("button", { name: "History" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByRole("button", { name: /^Accept / })).toBeNull();
    expect(calls).toContain("GET /api/review?state=decided");
  });

  it("displays the empty state rather than empty lists", async () => {
    renderWithProviders(<ReviewPage />);
    await vi.waitFor(() =>
      expect(statusLine()).toBe(
        "Nothing to review: no proposal awaits and no annotation is open.",
      ),
    );
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("renders a failed request with a retry", async () => {
    answers["/api/review?state=pending"] = { status: 500, body: {} };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderWithProviders(<ReviewPage />, { client });
    await vi.waitFor(() =>
      expect(statusLine()).toBe("Loading the review failed."),
    );
    expect(screen.queryByRole("list")).toBeNull();
    delete answers["/api/review?state=pending"];
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await vi.waitFor(() =>
      expect(statusLine()).toBe(
        "Nothing to review: no proposal awaits and no annotation is open.",
      ),
    );
  });

  it("refetches the lists and announces the outcome after an accept", async () => {
    answers["/api/review?state=pending"] = { body: PENDING };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderWithProviders(
      <>
        <GapCountReader />
        <ReviewPage />
      </>,
      { client },
    );
    // The tag inventory another editor left in the cache.
    client.setQueryData(["tags"], ["city"]);
    const gapReads = () => calls.filter((call) => call === "GET /api/gaps").length;
    await vi.waitFor(() => expect(gapReads()).toBe(1));
    const reads = () => calls.filter((call) => call === "GET /api/review?state=pending").length;
    await screen.findByText("2 items await a decision.");
    expect(reads()).toBe(1);
    // The decision lands; the lists answer without the decided proposal.
    answers["/api/review?state=pending"] = {
      body: { proposals: [], annotations: [reviewAnnotation()] },
    };
    fireEvent.click(screen.getByRole("button", { name: "Accept the proposal on Waterdeep" }));
    expect(calls).toContain("POST " + ACCEPT);
    await vi.waitFor(() => expect(reads()).toBe(2));
    const announced = await screen.findByText("The proposal is accepted and the record is updated.");
    expect(announced.getAttribute("role")).toBe("status");
    expect(client.getQueryState(["gaps"])?.isInvalidated).toBe(true);
    expect(client.getQueryState(["tags"])?.isInvalidated).toBe(true);
    expect(screen.getByText("1 item awaits a decision.")).toBeDefined();
    // Switching to the history retires the announcement.
    fireEvent.click(screen.getByRole("button", { name: "History" }));
    await screen.findByText("No decided proposal.");
    expect(screen.queryByText("The proposal is accepted and the record is updated.")).toBeNull();
    // The accepted record is read again: an open reading view follows.
    expect(calls.filter((call) => call === "GET /api/records/" + PENDING.proposals[0].record.id).length).toBeGreaterThan(1);
    // The accept is a record write: the gap count follows it too.
    await vi.waitFor(() => expect(gapReads()).toBe(2));
    expect(client.getQueryState(["tags"])?.isInvalidated).toBe(true);
  });

  it("keeps the already-decided refusal visible once the list drops its item", async () => {
    answers["/api/review?state=pending"] = { body: PENDING };
    renderWithProviders(<ReviewPage />);
    await screen.findByText("2 items await a decision.");
    // Another tab decided first: the accept answers 409, and the
    // refreshed list no longer carries the proposal.
    answers[ACCEPT] = { status: 409, body: { code: "proposal_already_decided" } };
    answers["/api/review?state=pending"] = {
      body: { proposals: [], annotations: [reviewAnnotation()] },
    };
    fireEvent.click(screen.getByRole("button", { name: "Accept the proposal on Waterdeep" }));
    await screen.findByText("1 item awaits a decision.");
    expect(screen.queryByRole("table")).toBeNull();
    const announced = screen.getByText("This proposal has already been accepted or rejected.");
    expect(announced.getAttribute("role")).toBe("status");
  });

  it("leaves a refused accept on its item, out of the announcement", async () => {
    answers["/api/review?state=pending"] = { body: PENDING };
    answers[ACCEPT] = { status: 400, body: { code: "source_readonly" } };
    renderWithProviders(<ReviewPage />);
    await screen.findByText("2 items await a decision.");
    fireEvent.click(screen.getByRole("button", { name: "Accept the proposal on Waterdeep" }));
    expect((await screen.findByRole("alert")).textContent).toBe(t("errors.source_readonly"));
    expect(screen.queryByText(t("errors.source_readonly"))?.getAttribute("role")).toBe("alert");
  });

  it("refetches its lists when the window becomes visible again", async () => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    answers["/api/review?state=pending"] = { body: { proposals: [], annotations: [] } };
    const client = new QueryClient();
    renderWithProviders(<ReviewPage />, { client });
    await vi.waitFor(() =>
      expect(statusLine()).toBe(
        "Nothing to review: no proposal awaits and no annotation is open.",
      ),
    );
    // A harness created a proposal while the window was away.
    answers["/api/review?state=pending"] = { body: PENDING };
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    expect(
      await screen.findByText("2 items await a decision."),
    ).toBeDefined();
    expect(await screen.findByRole("table")).toBeDefined();
  });
});
