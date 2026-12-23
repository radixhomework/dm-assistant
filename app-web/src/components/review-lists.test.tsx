import { beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, useQuery } from "@tanstack/react-query";
import { fireEvent, screen, within } from "@testing-library/react";
import { reviewListOptions } from "../api/review.js";
import { ReviewLists } from "./review-lists.js";
import type { ReviewLists as ReviewListsPayload } from "@dm/schemas";
import { useReviewDecision } from "./use-review-decision.js";
import { renderWithProviders } from "../testing/render.js";
import { reviewAnnotation, reviewProposal } from "../testing/review-fixtures.js";
import { formatDate } from "../i18n/format.js";

/** Dates render in the runtime timezone: the expectation follows it. */
const enDate = (iso: string) => formatDate(iso, "en");

const h = vi.hoisted(() => ({ linkProps: {} as Record<string, unknown> }));

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  Link: (props: Record<string, unknown>) => {
    h.linkProps = props;
    return <a href="#">{props.children as React.ReactNode}</a>;
  },
}));

const ACCEPT = "/api/review/proposals/20000000-0000-4000-8000-000000000001/accept";
const REJECT = "/api/review/proposals/20000000-0000-4000-8000-000000000001/reject";
const RESOLVE = "/api/review/annotations/20000000-0000-4000-8000-000000000002/resolve";

/** The lists with the decisions wired the way the page wires them. */
function Harness(props: { lists: ReviewListsPayload }) {
  const decision = useReviewDecision();
  return (
    <ReviewLists
      lists={props.lists}
      state="pending"
      decision={decision}
    />
  );
}

let posts: string[];
let answers: Record<string, { status: number; body: unknown }>;
let confirmAnswer: boolean;

function stubFetch() {
  posts = [];
  answers = {};
  confirmAnswer = true;
  vi.stubGlobal("confirm", vi.fn(() => confirmAnswer));
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const path = String(input);
      if (init?.method === "POST") {
        posts.push(path);
        const answer = answers[path];
        return answer
          ? { ok: false, status: answer.status, json: async () => answer.body }
          : { ok: true, status: 204, json: async () => undefined };
      }
      // The record title link resolves its route through the record.
      return {
        ok: true,
        json: async () => ({
          slug: "waterdeep",
          type: "places",
          perimeter: "world",
          title: "Waterdeep",
          tags: [],
          fields: {},
        }),
      };
    }),
  );
}

const ACCEPT_NAME = "Accept the proposal on Waterdeep";

describe("ReviewLists — a proposal as a change", () => {
  beforeEach(stubFetch);

  it("shows the current value beside the proposed one, then the justification, the token and the date", async () => {
    renderWithProviders(
      <Harness lists={{ proposals: [reviewProposal()], annotations: [] }} />,
    );
    const change = await screen.findByRole("table");
    // The label the record sheet uses, and the two values side by side.
    expect(within(change).getByRole("rowheader", { name: "Population" })).toBeDefined();
    expect(within(change).getByRole("columnheader", { name: "Current" })).toBeDefined();
    expect(within(change).getByRole("columnheader", { name: "Proposed" })).toBeDefined();
    expect(within(change).getByText("120000")).toBeDefined();
    expect(within(change).getByText("125000")).toBeDefined();
    expect(
      screen.getByText("The description contradicts the nations record."),
    ).toBeDefined();
    expect(
      screen.getByText(`Proposed on ${enDate("2026-12-18T10:00:00.000Z")} · via claude`),
    ).toBeDefined();
    // The record's title links to its reading view, once its route
    // resolved through the record.
    await screen.findByRole("link", { name: "Waterdeep" });
    expect(h.linkProps.to).toBe("/lore/$id");
    expect(screen.getByRole("button", { name: ACCEPT_NAME })).toBeDefined();
    expect(screen.getByRole("button", { name: "Reject the proposal on Waterdeep" })).toBeDefined();
  });

  it("distinguishes structured values with the same leaf value under different keys", async () => {
    const proposal = reviewProposal({
      current: { title: "Waterdeep", tags: [], fields: { statistics: { optional: { first: 1 } } } },
      content: { fields: { statistics: { optional: { second: 1 } } } },
    });
    renderWithProviders(<Harness lists={{ proposals: [proposal], annotations: [] }} />);
    const cells = within(await screen.findByRole("table")).getAllByRole("cell");
    expect(cells[0].textContent).toMatch(/optional.*first/);
    expect(cells[1].textContent).toMatch(/optional.*second/);
  });

  it("reads an empty current value as empty, not as missing", async () => {
    const proposal = reviewProposal({
      content: { tags: ["city", "port"] },
    });
    renderWithProviders(<Harness lists={{ proposals: [proposal], annotations: [] }} />);
    expect(await screen.findByText("(empty)")).toBeDefined();
    expect(screen.getByText("city, port")).toBeDefined();
    expect(within(screen.getByRole("table")).getByRole("rowheader", { name: "Tags" })).toBeDefined();
  });

  it("reads a field key the template does not declare as stored text", async () => {
    // A harness may set an unknown key: the page still shows the change
    // (the accept is what refuses it).
    const proposal = reviewProposal({
      content: { fields: { founder_name: "Ahghairon" } },
      current: { title: "Waterdeep", tags: [], fields: {} },
    });
    renderWithProviders(<Harness lists={{ proposals: [proposal], annotations: [] }} />);
    const table = await screen.findByRole("table");
    expect(within(table).getByRole("rowheader", { name: "founder_name" })).toBeDefined();
    expect(within(table).getByText("Ahghairon")).toBeDefined();
  });

  it("keeps the keys of a structured value, so the DM sees which property changes", async () => {
    // Two optional properties of a statistics block: the values alone
    // would read "10" on both sides.
    const proposal = reviewProposal({
      content: { fields: { statistics: { dexterity: 10 } } },
      current: { title: "Waterdeep", tags: [], fields: { statistics: { strength: 10 } } },
    });
    renderWithProviders(<Harness lists={{ proposals: [proposal], annotations: [] }} />);
    const table = await screen.findByRole("table");
    expect(within(table).getByText("strength: 10")).toBeDefined();
    expect(within(table).getByText("dexterity: 10")).toBeDefined();
    expect(within(table).queryByText("10")).toBeNull();
  });

  it("keeps a key whose value is empty, so adding it still reads as a change", async () => {
    // `formula: ""` and `checksMastery: {}` read empty — dropped, the
    // proposed value would look like the current one.
    const proposal = reviewProposal({
      content: {
        fields: { statistics: { strength: 10, formula: "", checksMastery: {}, expertise: null } },
      },
      current: { title: "Waterdeep", tags: [], fields: { statistics: { strength: 10 } } },
    });
    renderWithProviders(<Harness lists={{ proposals: [proposal], annotations: [] }} />);
    const table = await screen.findByRole("table");
    const proposed = () => within(table).getByText(/formula/).textContent;
    expect(proposed()).toBe('strength: 10 — formula: "" — checksMastery: {} — expertise: null');
  });

  it("keeps an empty entry in a list, so adding it still reads as a change", async () => {
    // The schema admits `["fire", ""]`; dropped, the proposed list would
    // read like the current one.
    const proposal = reviewProposal({
      content: { fields: { statistics: { resistances: ["fire", ""] } } },
      current: { title: "Waterdeep", tags: [], fields: { statistics: { resistances: ["fire"] } } },
    });
    renderWithProviders(<Harness lists={{ proposals: [proposal], annotations: [] }} />);
    const table = await screen.findByRole("table");
    expect(within(table).getByText("resistances: fire, \"\"")).toBeDefined();
  });

  it("reads a value that is an empty object as that object, not as an absent one", async () => {
    const proposal = reviewProposal({
      content: { fields: { statistics: {} } },
      current: { title: "Waterdeep", tags: [], fields: {} },
    });
    renderWithProviders(<Harness lists={{ proposals: [proposal], annotations: [] }} />);
    const table = await screen.findByRole("table");
    expect(within(table).getByText("(empty)")).toBeDefined();
    expect(within(table).getByText("{}")).toBeDefined();
  });

  it("renders hostile markup in a justification and a plain value as text", async () => {
    const proposal = reviewProposal({
      content: { title: '<img src=x onerror="alert(1)">' },
      justification: "<script>alert(1)</script><b>bold?</b>",
      current: { title: "Waterdeep", tags: [], fields: {} },
    });
    renderWithProviders(<Harness lists={{ proposals: [proposal], annotations: [] }} />);
    await screen.findByRole("table");
    expect(screen.getByText('<img src=x onerror="alert(1)">')).toBeDefined();
    expect(screen.getByText("<script>alert(1)</script><b>bold?</b>")).toBeDefined();
    // Nothing outside the application's own markup was created.
    expect(document.querySelectorAll("script, img, b")).toHaveLength(0);
  });

  it("opens each prose field from its own row, independently", async () => {
    const prose = "A paragraph of prose.";
    const proposal = reviewProposal({
      content: { fields: { public_description: prose, private_description: prose } },
      current: { title: "Waterdeep", tags: [], fields: {} },
    });
    renderWithProviders(<Harness lists={{ proposals: [proposal], annotations: [] }} />);
    await screen.findByRole("table");
    expect(screen.getAllByText("Long text, not shown yet")).toHaveLength(2);
    const row = screen.getByRole("row", { name: /^Public description/ });
    fireEvent.click(within(row).getByRole("button", { name: "Show the full change" }));
    await within(row).findByRole("button", { name: "Hide the full change" });
    // The other prose row keeps its own state.
    expect(
      within(screen.getByRole("row", { name: /^Private description/ })).getByRole(
        "button",
        { name: "Show the full change" },
      ),
    ).toBeDefined();
    expect(screen.getAllByText("Long text, not shown yet")).toHaveLength(1);
  });

  it("renders hostile markup in a proposed prose value without creating an element", async () => {
    const proposal = reviewProposal({
      content: {
        fields: {
          private_description:
            '<script>alert(1)</script>\n\n<img src=x onerror="alert(1)"> [link](javascript:alert(1))',
        },
      },
      current: { title: "Waterdeep", tags: [], fields: {} },
    });
    renderWithProviders(<Harness lists={{ proposals: [proposal], annotations: [] }} />);
    // Prose opens on demand: one read-only editor per value shown.
    fireEvent.click(await screen.findByRole("button", { name: "Show the full change" }));
    await vi.waitFor(() => expect(screen.getByRole("button", { name: "Hide the full change" })).toBeDefined());
    expect(document.querySelectorAll("script, img")).toHaveLength(0);
    expect(document.querySelector('a[href^="javascript:"]')).toBeNull();
    expect(screen.getByRole("button", { name: "Hide the full change" }).getAttribute("aria-expanded")).toBe("true");
  });
});

describe("ReviewLists — the decisions", () => {
  beforeEach(stubFetch);

  it("asks a confirmation before accepting, and does nothing when it is declined", async () => {
    confirmAnswer = false;
    renderWithProviders(
      <Harness lists={{ proposals: [reviewProposal()], annotations: [reviewAnnotation()] }} />,
    );
    fireEvent.click(await screen.findByRole("button", { name: ACCEPT_NAME }));
    expect(confirm).toHaveBeenCalledWith(
      "Apply this change to the record? This cannot be undone.",
    );
    expect(posts).toEqual([]);
    expect(screen.queryByText("The proposal is accepted and the record is updated.")).toBeNull();
  });

  it("accepts after the confirmation", async () => {
    renderWithProviders(
      <Harness lists={{ proposals: [reviewProposal()], annotations: [reviewAnnotation()] }} />,
    );
    fireEvent.click(await screen.findByRole("button", { name: ACCEPT_NAME }));
    await vi.waitFor(() => expect(posts).toEqual([ACCEPT]));
  });

  it("rejects and resolves without a confirmation", async () => {
    renderWithProviders(
      <Harness lists={{ proposals: [reviewProposal()], annotations: [reviewAnnotation()] }} />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Reject the proposal on Waterdeep" }));
    await vi.waitFor(() => expect(posts).toEqual([REJECT]));
    const resolve = screen.getByRole("button", { name: "Resolve the annotation on Waterdeep" }) as HTMLButtonElement;
    // The first decision done, the next action is open again.
    await vi.waitFor(() => expect(resolve.disabled).toBe(false));
    fireEvent.click(resolve);
    await vi.waitFor(() => expect(posts).toEqual([REJECT, RESOLVE]));
    expect(confirm).not.toHaveBeenCalled();
  });

  it("shows a refusal on its item, the field keys as stored", async () => {
    answers[ACCEPT] = {
      status: 400,
      body: {
        code: "fields_invalid",
        message: "fields_invalid",
        issues: [{ path: "population", message: "no" }],
      },
    };
    renderWithProviders(
      <Harness lists={{ proposals: [reviewProposal()], annotations: [] }} />,
    );
    fireEvent.click(await screen.findByRole("button", { name: ACCEPT_NAME }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(
      "Some field values are invalid — check the highlighted fields. Refused fields: population",
    );
    // The item stays pending: its actions remain.
    expect(screen.getByRole("button", { name: ACCEPT_NAME })).toBeDefined();
  });

  it("shows the already-decided refusal of a second tab and refreshes the lists", async () => {
    answers[ACCEPT] = { status: 409, body: { code: "proposal_already_decided" } };
    let reads = 0;
    // A view that holds the pending list the way the page does.
    function ListReader() {
      const list = useQuery({
        ...reviewListOptions("pending"),
        queryFn: async () => {
          reads += 1;
          return { proposals: [], annotations: [] };
        },
      });
      return <output aria-hidden>{String(list.data !== undefined)}</output>;
    }
    const client = new QueryClient();
    const view = renderWithProviders(
      <>
        <ListReader />
        <Harness lists={{ proposals: [reviewProposal()], annotations: [] }} />
      </>,
      { client },
    );
    await vi.waitFor(() => expect(reads).toBe(1));
    fireEvent.click(await screen.findByRole("button", { name: ACCEPT_NAME }));
    // The item is about to leave the list: its refusal is not stored on
    // it but announced (the page test reads the announcement).
    await vi.waitFor(() => expect(reads).toBe(2));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(posts).toEqual([ACCEPT]);
    view.unmount();
  });

  it("decides one item at a time", async () => {
    let release!: () => void;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (init?.method === "POST" && url.includes("/annotations/")) {
          posts.push(url);
          return { ok: true, status: 204, json: async () => undefined };
        }
        if (init?.method === "POST") {
          posts.push(url);
          await new Promise<void>((resolve) => {
            release = resolve;
          });
          return { ok: true, status: 204, json: async () => undefined };
        }
        return { ok: true, json: async () => ({ perimeter: "world" }) };
      }),
    );
    renderWithProviders(
      <Harness lists={{ proposals: [reviewProposal()], annotations: [reviewAnnotation()] }} />,
    );
    fireEvent.click(await screen.findByRole("button", { name: ACCEPT_NAME }));
    // While the accept is in flight every other action is disabled.
    const resolveButton = screen.getByRole("button", { name: "Resolve the annotation on Waterdeep" });
    expect((resolveButton as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(resolveButton);
    release();
    await vi.waitFor(() =>
      expect((resolveButton as HTMLButtonElement).disabled).toBe(false),
    );
    expect(posts).toEqual([ACCEPT]);
  });

  it("shows the outcome, the decider and the date of a decided item, and no action", async () => {
    renderWithProviders(
      <ReviewLists
        lists={{
          proposals: [
            reviewProposal({
              status: "accepted",
              decidedAt: "2026-12-19T09:00:00.000Z",
              decidedBy: { id: "30000000-0000-4000-8000-000000000002", displayName: "Ada" },
            }),
          ],
          annotations: [
            reviewAnnotation({
              resolvedAt: "2026-12-19T09:30:00.000Z",
              resolvedBy: null,
            }),
          ],
        }}
        state="decided"
        decision={{ pendingId: null, errors: {}, outcome: null, decide: vi.fn(), clearOutcome: vi.fn() }}
      />,
    );
    expect(
      await screen.findByText(`Accepted on ${enDate("2026-12-19T09:00:00.000Z")} by Ada`),
    ).toBeDefined();
    expect(
      screen.getByText(`Resolved on ${enDate("2026-12-19T09:30:00.000Z")}`),
    ).toBeDefined();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("ReviewLists — an annotation as a message", () => {
  beforeEach(stubFetch);

  it("shows the record's title as a link, the message as plain text, the token and the date", async () => {
    renderWithProviders(
      <Harness lists={{ proposals: [], annotations: [reviewAnnotation()] }} />,
    );
    await screen.findByRole("link", { name: "Waterdeep" });
    expect(h.linkProps.to).toBe("/lore/$id");
    expect(
      screen.getByText("The population figure differs from the one in the nations record."),
    ).toBeDefined();
    expect(
      screen.getByText(`Annotated on ${enDate("2026-12-17T10:00:00.000Z")} · via claude`),
    ).toBeDefined();
    expect(screen.getByRole("button", { name: "Resolve the annotation on Waterdeep" })).toBeDefined();
  });

  it("renders a hostile message as text", async () => {
    const annotation = reviewAnnotation({
      message: '<img src=x onerror="alert(1)"> see the nations record',
    });
    renderWithProviders(<Harness lists={{ proposals: [], annotations: [annotation] }} />);
    expect(
      await screen.findByText('<img src=x onerror="alert(1)"> see the nations record'),
    ).toBeDefined();
    expect(document.querySelectorAll("img")).toHaveLength(0);
  });

  it("says so when a list is empty, in both states", async () => {
    const decision = { pendingId: null, errors: {}, outcome: null, decide: vi.fn(), clearOutcome: vi.fn() };
    const view = renderWithProviders(
      <ReviewLists lists={{ proposals: [], annotations: [] }} state="pending" decision={decision} />,
    );
    expect(await screen.findByText("No proposal awaits decision.")).toBeDefined();
    expect(screen.getByText("No unresolved annotation.")).toBeDefined();
    view.rerender(
      <ReviewLists lists={{ proposals: [], annotations: [] }} state="decided" decision={decision} />,
    );
    expect(screen.getByText("No decided proposal.")).toBeDefined();
    expect(screen.getByText("No resolved annotation.")).toBeDefined();
    expect(screen.queryByRole("list")).toBeNull();
  });
});
