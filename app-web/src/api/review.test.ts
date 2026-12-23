import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  acceptProposal,
  fetchRecordReview,
  fetchReview,
  fetchReviewCounts,
  recordReviewOptions,
  refreshReview,
  rejectProposal,
  resolveAnnotation,
  reviewCountOptions,
  reviewListOptions,
} from "./review.js";
import { ApiError } from "./client.js";

/** A client whose review query is loading, its request held in flight
 * by the test. */
function loadingClient(queryKey: string[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const queryFn = vi.fn(() => new Promise(() => undefined));
  const observer = new QueryObserver(client, { queryKey, queryFn });
  const unsubscribe = observer.subscribe(() => undefined);
  return { client, queryFn, unsubscribe };
}

describe("refreshReview", () => {
  afterEach(() => vi.clearAllMocks());

  it("cancels a request in flight so the refresh reads after the decision", async () => {
    // The pending list was requested before a decision landed and has
    // not answered: invalidating alone would keep waiting on it, and its
    // result may still carry the decided item.
    const { client, queryFn, unsubscribe } = loadingClient(["review", "list", "pending"]);
    try {
      await vi.waitFor(() => expect(queryFn).toHaveBeenCalledTimes(1));
      refreshReview(client);
      await vi.waitFor(() => expect(queryFn).toHaveBeenCalledTimes(2));
    } finally {
      unsubscribe();
      client.clear();
    }
  });

  it("cancels, then invalidates, the review keys alone and without awaiting", async () => {
    const client = new QueryClient();
    const cancel = vi.spyOn(client, "cancelQueries").mockResolvedValue();
    const invalidate = vi.spyOn(client, "invalidateQueries").mockResolvedValue();
    try {
      expect(refreshReview(client)).toBeUndefined();
      expect(cancel).toHaveBeenCalledWith({ queryKey: ["review"] });
      await vi.waitFor(() =>
        expect(invalidate).toHaveBeenCalledWith({ queryKey: ["review"] }),
      );
      expect(invalidate).toHaveBeenCalledTimes(1);
    } finally {
      cancel.mockRestore();
      invalidate.mockRestore();
    }
  });
});

describe("review query options", () => {
  it("reads fresh, never retries, and refetches when the window is focused", () => {
    // A counter has no form state to reset, so the focus refetch the
    // client turns off globally is turned back on per query.
    for (const options of [
      reviewCountOptions,
      reviewListOptions("pending"),
      reviewListOptions("decided"),
      recordReviewOptions("waterdeep"),
    ]) {
      expect(options.staleTime).toBe(0);
      expect(options.retry).toBe(false);
      expect(options.refetchOnWindowFocus).toBe(true);
    }
  });

  it("keys the pending and decided lists apart, and one record's items on its own", () => {
    expect(reviewListOptions("pending").queryKey).toEqual(["review", "list", "pending"]);
    expect(reviewListOptions("decided").queryKey).toEqual(["review", "list", "decided"]);
    expect(reviewCountOptions.queryKey).toEqual(["review", "counts"]);
    expect(recordReviewOptions("waterdeep").queryKey).toEqual(["record-review", "waterdeep"]);
  });
});

describe("review reads and decisions", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("requests the list of a state and the counts on their routes", async () => {
    const fetchMock = vi.fn(async (_input: string, _init?: RequestInit) => ({
      ok: true,
      json: async () => ({ proposals: [], annotations: [] }),
    }));
    vi.stubGlobal("fetch", fetchMock);
    await fetchReview("pending");
    await fetchReview("decided");
    await fetchReviewCounts();
    await fetchRecordReview("waterdeep");
    expect(fetchMock.mock.calls.map(([input]) => input)).toEqual([
      "/api/review?state=pending",
      "/api/review?state=decided",
      "/api/review/counts",
      "/api/records/waterdeep/review",
    ]);
  });

  it("posts the three decisions", async () => {
    const fetchMock = vi.fn(async (_input: string, _init?: RequestInit) => ({
      ok: true,
      status: 204,
    }));
    vi.stubGlobal("fetch", fetchMock);
    await acceptProposal("p1");
    await rejectProposal("p2");
    await resolveAnnotation("a1");
    expect(fetchMock.mock.calls.map(([input, init]) => [input, init?.method])).toEqual([
      ["/api/review/proposals/p1/accept", "POST"],
      ["/api/review/proposals/p2/reject", "POST"],
      ["/api/review/annotations/a1/resolve", "POST"],
    ]);
  });

  it("surfaces a refusal as an ApiError carrying its code and payload", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: false,
        status: 409,
        json: async () => ({ code: "proposal_already_decided", message: "proposal_already_decided" }),
      })),
    );
    await expect(acceptProposal("p1")).rejects.toMatchObject({
      code: "proposal_already_decided",
    } satisfies Partial<ApiError>);
  });
});
