import { beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, useQuery } from "@tanstack/react-query";
import { fireEvent, screen, within } from "@testing-library/react";
import { RecordSheet } from "./record-sheet.js";
import { renderWithProviders } from "../testing/render.js";
import { emptyReview, reviewAnnotation, reviewProposal } from "../testing/review-fixtures.js";
import { formatDate } from "../i18n/format.js";
import { api } from "../api/client.js";
import type { ReviewLists } from "@dm/schemas";
import type { Entity } from "../types.js";

/** Dates render in the runtime timezone: the expectation follows it. */
const enDate = (iso: string) => formatDate(iso, "en");

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  Link: (props: Record<string, unknown>) => (
    <a href="#">{props.children as React.ReactNode}</a>
  ),
}));

const ID = "10000000-0000-4000-8000-000000000001";
const REVIEW = "/api/records/waterdeep/review";
const ACCEPT = "/api/review/proposals/20000000-0000-4000-8000-000000000001/accept";
const REJECT = "/api/review/proposals/20000000-0000-4000-8000-000000000001/reject";

const ACCEPT_NAME = "Accept the proposal on Waterdeep";
const REJECT_NAME = "Reject the proposal on Waterdeep";
const RESOLVE_NAME = "Resolve the annotation on Waterdeep";

function waterdeep(overrides: Partial<Entity> = {}): Entity {
  return {
    id: ID,
    slug: "waterdeep",
    type: "places",
    perimeter: "world",
    title: "Waterdeep",
    tags: [],
    fields: { population: 120000 },
    references: {},
    ...overrides,
  } as Entity;
}

const DECIDED_PROPOSAL = reviewProposal({
  id: "20000000-0000-4000-8000-000000000003",
  status: "accepted",
  decidedAt: "2026-12-19T10:00:00.000Z",
  decidedBy: { id: "30000000-0000-4000-8000-000000000002", displayName: "Benoît" },
});
const RESOLVED_ANNOTATION = reviewAnnotation({
  id: "20000000-0000-4000-8000-000000000004",
  resolvedAt: "2026-12-19T11:00:00.000Z",
  resolvedBy: { id: "30000000-0000-4000-8000-000000000002", displayName: "Benoît" },
});

/** A POST route answered with a refusal instead of 204. */
type Refusal = Record<string, { readonly status: number; readonly body: unknown }>;

/** Answers the record's routes: the review route with `review` (read
 * at call time, so a decision can change it; an Error answers 500), the
 * rest with empty payloads; a POST answers 204 unless `refusals` names
 * its route. */
function stubFetch(
  review: () => ReviewLists | Error,
  record: () => unknown = () => waterdeep(),
  refusals: Refusal = {},
) {
  vi.stubGlobal("confirm", vi.fn(() => true));
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      const refusal = refusals[input];
      return refusal
        ? { ok: false, status: refusal.status, json: async () => refusal.body }
        : { ok: true, status: 204, json: async () => undefined };
    }
    if (input === REVIEW) {
      const answer = review();
      return answer instanceof Error
        ? { ok: false, status: 500, json: async () => ({ message: "Unavailable" }) }
        : { ok: true, json: async () => answer };
    }
    if (input.endsWith("/backlinks")) {
      return { ok: true, json: async () => ({ fields: {}, mentions: [] }) };
    }
    if (input.endsWith("/external-refs")) return { ok: true, json: async () => [] };
    return { ok: true, json: async () => record() };
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

/** The section's heading, once its answer landed. */
const reviewHeading = () => screen.findByRole("heading", { name: "Review", level: 2 });

describe("RecordReviewSection", () => {
  beforeEach(() => {
    document.documentElement.lang = "en";
  });

  it("shows a pending proposal and an unresolved annotation after the backlinks, this record unlinked", async () => {
    const review: ReviewLists = { proposals: [reviewProposal()], annotations: [reviewAnnotation()] };
    const fetchMock = stubFetch(() => review);
    renderWithProviders(<RecordSheet record={waterdeep()} />);

    const heading = await reviewHeading();
    // After the backlinks section.
    const backlinks = screen.getByRole("heading", { name: "Backlinks", level: 2 });
    expect(
      backlinks.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(fetchMock.mock.calls.map(([input]) => input)).toContain(REVIEW);

    // The same cards as the review page: the change, the justification,
    // the annotation message, and the actions.
    const change = screen.getByRole("table");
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
    expect(screen.getByRole("button", { name: ACCEPT_NAME })).toBeDefined();
    expect(screen.getByRole("button", { name: REJECT_NAME })).toBeDefined();
    expect(screen.getByRole("button", { name: RESOLVE_NAME })).toBeDefined();
    // The record does not link to itself.
    expect(screen.queryByRole("link", { name: "Waterdeep" })).toBeNull();
    // No decided item: no History group.
    expect(screen.queryByRole("heading", { name: "History" })).toBeNull();
  });

  it("renders no section on an empty answer", async () => {
    stubFetch(() => emptyReview());
    const client = new QueryClient();
    renderWithProviders(<RecordSheet record={waterdeep()} />, { client });
    // The empty answer is applied before the absence is read: a section
    // rendered for it would be committed by then.
    await vi.waitFor(() =>
      expect(client.getQueryState(["record-review", "waterdeep"])?.status).toBe("success"),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByRole("heading", { name: "Review" })).toBeNull();
    expect(screen.queryByRole("button", { name: ACCEPT_NAME })).toBeNull();
  });

  it("shows the section on an imported record carrying an annotation", async () => {
    const imported = waterdeep({
      type: "conditions",
      title: "Blinded",
      source: { id: "s1", name: "Open5e (SRD 5.2)", internal: false },
    });
    stubFetch(() => ({ proposals: [], annotations: [reviewAnnotation()] }));
    // The sheet renders the imported record itself, as a record page does.
    renderWithProviders(<RecordSheet record={imported} />);
    expect(screen.getByText("Open5e (SRD 5.2)")).toBeDefined();
    await reviewHeading();
    expect(screen.getByRole("button", { name: RESOLVE_NAME })).toBeDefined();
  });

  it("lists the decided items after the pending ones, without actions", async () => {
    stubFetch(() => ({
      proposals: [reviewProposal(), DECIDED_PROPOSAL],
      annotations: [RESOLVED_ANNOTATION],
    }));
    renderWithProviders(<RecordSheet record={waterdeep()} />);
    await reviewHeading();
    expect(screen.getByRole("heading", { name: "History", level: 3 })).toBeDefined();
    // The pending proposal keeps its actions; the accepted one shows its outcome.
    expect(screen.getAllByRole("button", { name: ACCEPT_NAME })).toHaveLength(1);
    expect(
      screen.getByText(`Accepted on ${enDate("2026-12-19T10:00:00.000Z")} by Benoît`),
    ).toBeDefined();
    expect(
      screen.getByText(`Resolved on ${enDate("2026-12-19T11:00:00.000Z")} by Benoît`),
    ).toBeDefined();
    expect(screen.queryByRole("button", { name: RESOLVE_NAME })).toBeNull();
    // Pending items first, the History group after them.
    const accept = screen.getByRole("button", { name: ACCEPT_NAME });
    const history = screen.getByRole("heading", { name: "History", level: 3 });
    expect(
      accept.compareDocumentPosition(history) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("offers Retry when the request fails rather than reading as an empty record", async () => {
    vi.stubGlobal("confirm", vi.fn(() => true));
    let fail = true;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input === REVIEW) {
          return fail
            ? { ok: false, status: 500, json: async () => ({ message: "Unavailable" }) }
            : { ok: true, json: async () => emptyReview() };
        }
        if (input.endsWith("/backlinks")) {
          return { ok: true, json: async () => ({ fields: {}, mentions: [] }) };
        }
        if (input.endsWith("/external-refs")) return { ok: true, json: async () => [] };
        return { ok: true, status: 204, json: async () => ({}) };
      }),
    );
    renderWithProviders(<RecordSheet record={waterdeep()} />);
    const retry = await screen.findByRole("button", { name: "Retry" });
    expect(screen.getByText("Loading the review failed.")).toBeDefined();
    // A recovered request on a record without items removes the section.
    fail = false;
    fireEvent.click(retry);
    await vi.waitFor(() =>
      expect(screen.queryByRole("heading", { name: "Review" })).toBeNull(),
    );
  });
});

/** The record page's reading of the record: the `["record", id]` query
 * feeding the sheet, the way RecordReadView wires it. */
function ReadingView(props: { readonly record: Entity }) {
  const record = useQuery({
    queryKey: ["record", ID],
    queryFn: () => api<Entity>(`/api/records/${ID}`),
  });
  return <RecordSheet record={record.data ?? props.record} />;
}

describe("RecordReviewSection — deciding from the record", () => {
  beforeEach(() => {
    document.documentElement.lang = "en";
  });

  it("an accept refreshes the review queries and the record, so the reading view shows the new values", async () => {
    let review: ReviewLists = { proposals: [reviewProposal()], annotations: [] };
    let accepted = false;
    const fetchMock = stubFetch(
      () => review,
      () => (accepted ? waterdeep({ fields: { population: 125000 } }) : waterdeep()),
    );
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    vi.spyOn(client, "cancelQueries");
    renderWithProviders(<ReadingView record={waterdeep()} />, { client });
    await reviewHeading();
    const recordReads = () =>
      fetchMock.mock.calls.filter(([input]) => input === `/api/records/${ID}`).length;
    expect(recordReads()).toBe(1);

    fireEvent.click(screen.getByRole("button", { name: ACCEPT_NAME }));
    await vi.waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([input, init]) => input === ACCEPT && init?.method === "POST",
        ),
      ).toBe(true),
    );
    // The stored answer follows the decision.
    accepted = true;
    review = { proposals: [{ ...reviewProposal(), status: "accepted", decidedAt: "2026-12-20T10:00:00.000Z", decidedBy: null }], annotations: [] };

    // The reading view shows the applied value without a reload.
    await vi.waitFor(() =>
      expect(
        [...document.querySelectorAll(".record-read-fields")].some((list) =>
          list.textContent?.includes("125000"),
        ),
      ).toBe(true),
    );
    expect(recordReads()).toBe(2);
    // The review (header count and lists), the record, and the section's own query.
    const keys = invalidate.mock.calls.map(([filters]) => (filters as { queryKey: unknown[] }).queryKey);
    expect(keys).toContainEqual(["review"]);
    expect(keys).toContainEqual(["record", ID]);
    expect(keys).toContainEqual(["record-review", "waterdeep"]);
    // The reference badges follow: they match the record's title.
    expect(keys).toContainEqual(["external-refs", "waterdeep"]);
    // A request read before the decision landed is cancelled, not reused.
    const cancelled = vi.mocked(client.cancelQueries).mock.calls.map(
      ([filters]) => (filters as { queryKey: unknown[] }).queryKey,
    );
    expect(cancelled).toContainEqual(["record-review", "waterdeep"]);
    expect(cancelled).toContainEqual(["external-refs", "waterdeep"]);
    // The item left the pending items and joined the decided ones.
    await vi.waitFor(() =>
      expect(screen.queryByRole("button", { name: REJECT_NAME })).toBeNull(),
    );
    // The record now carries a decided item only: the section stays, and
    // the outcome line names the decision.
    expect(screen.getByRole("heading", { name: "Review", level: 2 })).toBeDefined();
    expect(
      await screen.findByText(`Accepted on ${enDate("2026-12-20T10:00:00.000Z")}`),
    ).toBeDefined();
    invalidate.mockRestore();
  });

  it("a reject moves the proposal to the decided items and leaves the record unchanged", async () => {
    let review: ReviewLists = { proposals: [reviewProposal()], annotations: [] };
    const fetchMock = stubFetch(() => review);
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    renderWithProviders(<ReadingView record={waterdeep()} />, { client });
    await reviewHeading();

    fireEvent.click(screen.getByRole("button", { name: REJECT_NAME }));
    await vi.waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([input, init]) => input === REJECT && init?.method === "POST",
        ),
      ).toBe(true),
    );
    review = {
      proposals: [{ ...reviewProposal(), status: "rejected", decidedAt: "2026-12-20T10:00:00.000Z", decidedBy: null }],
      annotations: [],
    };
    await vi.waitFor(() =>
      expect(screen.queryByRole("button", { name: ACCEPT_NAME })).toBeNull(),
    );
    expect(
      await screen.findByText(`Rejected on ${enDate("2026-12-20T10:00:00.000Z")}`),
    ).toBeDefined();
    // Announced through an output element, as the review page does.
    expect(screen.getByRole("status").tagName).toBe("OUTPUT");
    expect(screen.getByRole("status").textContent).toBe(
      "The proposal is rejected; the record is unchanged.",
    );
    // Nothing but the review is refreshed: the record was not written.
    const keys = invalidate.mock.calls.map(([filters]) => (filters as { queryKey: unknown[] }).queryKey);
    expect(keys).toContainEqual(["review"]);
    expect(keys).toContainEqual(["record-review", "waterdeep"]);
    expect(keys).not.toContainEqual(["record", ID]);
    expect(
      fetchMock.mock.calls.filter(([input]) => input === `/api/records/${ID}`),
    ).toHaveLength(1);
    invalidate.mockRestore();
  });

  it("refreshes the record when the proposal was decided elsewhere: another tab may have accepted it", async () => {
    const fetchMock = stubFetch(
      () => ({ proposals: [reviewProposal()], annotations: [] }),
      () => waterdeep(),
      {
        [ACCEPT]: {
          status: 409,
          body: { code: "proposal_already_decided", message: "proposal_already_decided" },
        },
      },
    );
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    renderWithProviders(<ReadingView record={waterdeep()} />, { client });
    await reviewHeading();
    const recordReads = () =>
      fetchMock.mock.calls.filter(([input]) => input === `/api/records/${ID}`).length;
    expect(recordReads()).toBe(1);

    fireEvent.click(screen.getByRole("button", { name: ACCEPT_NAME }));
    await vi.waitFor(() => expect(recordReads()).toBe(2));
    const keys = invalidate.mock.calls.map(([filters]) => (filters as { queryKey: unknown[] }).queryKey);
    expect(keys).toContainEqual(["record", ID]);
    expect(keys).toContainEqual(["review"]);
    // Said on the page, not stored on an item that the refresh takes away.
    expect(
      await screen.findByText("This proposal has already been accepted or rejected."),
    ).toBeDefined();
    expect(screen.queryByRole("alert")).toBeNull();
    invalidate.mockRestore();
  });

  it("refreshes the record when a reject is refused as already decided", async () => {
    // The refusal does not say which decision won: another tab may have
    // accepted the proposal, and the reading view must not keep stale values.
    const fetchMock = stubFetch(
      () => ({ proposals: [reviewProposal()], annotations: [] }),
      () => waterdeep(),
      {
        [REJECT]: {
          status: 409,
          body: { code: "proposal_already_decided", message: "proposal_already_decided" },
        },
      },
    );
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    renderWithProviders(<ReadingView record={waterdeep()} />, { client });
    await reviewHeading();
    const recordReads = () =>
      fetchMock.mock.calls.filter(([input]) => input === `/api/records/${ID}`).length;

    fireEvent.click(screen.getByRole("button", { name: REJECT_NAME }));
    await vi.waitFor(() => expect(recordReads()).toBe(2));
    const keys = invalidate.mock.calls.map(([filters]) => (filters as { queryKey: unknown[] }).queryKey);
    expect(keys).toContainEqual(["record", ID]);
    expect(
      await screen.findByText("This proposal has already been accepted or rejected."),
    ).toBeDefined();
    invalidate.mockRestore();
  });

  it("keeps the loaded items and the outcome of a decision when a refresh fails", async () => {
    const UNAVAILABLE = new Error("Unavailable");
    let review: ReviewLists | Error = { proposals: [reviewProposal()], annotations: [] };
    stubFetch(() => review);
    const client = new QueryClient();
    renderWithProviders(<ReadingView record={waterdeep()} />, { client });
    await reviewHeading();
    const outcome = "The proposal is rejected; the record is unchanged.";
    const decidedLine = `Rejected on ${enDate("2026-12-20T10:00:00.000Z")}`;
    const rejected: ReviewLists = {
      proposals: [
        { ...reviewProposal(), status: "rejected", decidedAt: "2026-12-20T10:00:00.000Z", decidedBy: null },
      ],
      annotations: [],
    };
    // The stored answer follows the decision before it is taken: the
    // refresh the decision triggers must read the decided proposal.
    review = rejected;
    fireEvent.click(screen.getByRole("button", { name: REJECT_NAME }));
    expect(await screen.findByText(outcome)).toBeDefined();
    expect(await screen.findByText(decidedLine)).toBeDefined();

    // The window regains focus and the refresh fails: what was loaded stays.
    review = UNAVAILABLE;
    await client.refetchQueries({ queryKey: ["record-review", "waterdeep"] });
    expect(await screen.findByText("Loading the review failed.")).toBeDefined();
    // A failure nobody asked for is announced, not only displayed.
    expect(
      screen.getByText("Loading the review failed.").closest("[aria-live='polite']"),
    ).not.toBeNull();
    expect(screen.getByText(outcome)).toBeDefined();
    expect(screen.getByText(decidedLine)).toBeDefined();
    expect(screen.queryByRole("heading", { name: "History" })).toBeNull();
    expect(screen.queryByRole("button", { name: REJECT_NAME })).toBeNull();

    // Retry recovers, and the failure line goes.
    review = rejected;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await vi.waitFor(() =>
      expect(screen.queryByText("Loading the review failed.")).toBeNull(),
    );
    expect(screen.getByText(decidedLine)).toBeDefined();
  });

  it("shows the section with the failure when a record without items fails to refresh", async () => {
    let review: ReviewLists | Error = emptyReview();
    stubFetch(() => review);
    const client = new QueryClient();
    renderWithProviders(<ReadingView record={waterdeep()} />, { client });
    await screen.findByRole("heading", { name: "Backlinks", level: 2 });
    await vi.waitFor(() =>
      expect(client.getQueryState(["record-review", "waterdeep"])?.status).toBe("success"),
    );
    expect(screen.queryByRole("heading", { name: "Review" })).toBeNull();

    review = new Error("Unavailable");
    await client.refetchQueries({ queryKey: ["record-review", "waterdeep"] });
    expect(await screen.findByRole("heading", { name: "Review", level: 2 })).toBeDefined();
    expect(screen.getByText("Loading the review failed.")).toBeDefined();
  });
});
