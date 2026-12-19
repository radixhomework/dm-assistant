import type { QueryClient } from "@tanstack/react-query";
import type {
  ReviewAnnotation,
  ReviewCounts,
  ReviewLists,
  ReviewProposal,
  ReviewState,
} from "@dm/schemas";
import { api } from "./client.js";
import { queryClient } from "../query-client.js";

export type {
  ReviewAnnotation,
  ReviewCounts,
  ReviewLists,
  ReviewProposal,
  ReviewState,
};

/**
 * The review (proposals-and-annotations capability): what the DM sees
 * of what a harness created, and the three decisions. Every route sits
 * behind the session — these calls carry the cookie and nothing else.
 */

/**
 * Refreshes the review cache after a decision and wherever records are
 * deleted (a record takes its items with it): the header count and the
 * lists must follow without a page reload. A request still in flight is
 * cancelled first — it may have read the lists before the write landed,
 * and invalidating alone would reuse its result. `client` is the query
 * client the calling view renders with.
 */
export function refreshReview(client: QueryClient = queryClient): void {
  void client
    .cancelQueries({ queryKey: ["review"] })
    .then(() => client.invalidateQueries({ queryKey: ["review"] }));
}

/**
 * The options every review query shares: read fresh, never retry (the
 * views report the failure and offer Retry), and refetch when the window
 * regains focus — a harness creates items outside the UI, and a counter
 * has no form state for a refetch to reset (query-client.ts records why
 * the global default is off).
 */
const reviewQueryOptions = {
  staleTime: 0,
  retry: false as const,
  refetchOnWindowFocus: true as const,
};

/** The header entry's payload: two numbers, no proposal content. */
export const reviewCountOptions = {
  ...reviewQueryOptions,
  queryKey: ["review", "counts"],
  queryFn: () => fetchReviewCounts(),
};

/** The inbox (`pending`) or the history (`decided`). */
export function reviewListOptions(state: ReviewState) {
  return {
    ...reviewQueryOptions,
    queryKey: ["review", "list", state],
    queryFn: () => fetchReview(state),
  };
}

/** One record's items, every state — the record section's own query. */
export function recordReviewOptions(slugOrId: string) {
  return {
    ...reviewQueryOptions,
    queryKey: ["record-review", slugOrId],
    queryFn: () => fetchRecordReview(slugOrId),
  };
}

/** The two lists of a state: what awaits, or the history. */
export function fetchReview(state: ReviewState): Promise<ReviewLists> {
  return api<ReviewLists>(`/api/review?state=${state}`);
}

/** The number of proposals awaiting decision and of unresolved annotations. */
export function fetchReviewCounts(): Promise<ReviewCounts> {
  return api<ReviewCounts>("/api/review/counts");
}

/** The two lists of one record, whatever the state of its items. */
export function fetchRecordReview(slugOrId: string): Promise<ReviewLists> {
  return api<ReviewLists>(`/api/records/${slugOrId}/review`);
}

/** Applies the proposal through the record's save path; a refusal
 * answers `fields_invalid`, `source_readonly`, `asset_not_found`… and
 * leaves the proposal awaiting. `proposal_already_decided` (409) means
 * another tab decided first. */
export function acceptProposal(id: string): Promise<void> {
  return api<void>(`/api/review/proposals/${id}/accept`, { method: "POST" });
}

export function rejectProposal(id: string): Promise<void> {
  return api<void>(`/api/review/proposals/${id}/reject`, { method: "POST" });
}

export function resolveAnnotation(id: string): Promise<void> {
  return api<void>(`/api/review/annotations/${id}/resolve`, { method: "POST" });
}
