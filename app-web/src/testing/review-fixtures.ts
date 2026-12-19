import type { ReviewAnnotation, ReviewLists, ReviewProposal } from "@dm/schemas";

/** The answer of a record that carries no proposal and no annotation:
 * every `fetch` stub that falls through to a record body answers the
 * record's review route with this, so the review section never receives
 * the record itself for the review payload. */
export function emptyReview(): ReviewLists {
  return { proposals: [], annotations: [] };
}

const RECORD = {
  id: "10000000-0000-4000-8000-000000000001",
  slug: "waterdeep",
  title: "Waterdeep",
  type: "places",
  perimeter: "world",
} as const;

/** A pending proposal on Waterdeep, setting its population. */
export function reviewProposal(
  overrides: Partial<ReviewProposal> = {},
): ReviewProposal {
  return {
    id: "20000000-0000-4000-8000-000000000001",
    status: "proposed",
    content: {
      fields: { population: 125000 },
    },
    justification: "The description contradicts the nations record.",
    record: RECORD,
    current: { title: "Waterdeep", tags: [], fields: { population: 120000 } },
    author: { id: "30000000-0000-4000-8000-000000000001", displayName: "Benoît" },
    token: { id: "40000000-0000-4000-8000-000000000001", name: "claude" },
    createdAt: "2026-12-18T10:00:00.000Z",
    decidedAt: null,
    decidedBy: null,
    ...overrides,
  };
}

/** An unresolved annotation on Waterdeep. */
export function reviewAnnotation(
  overrides: Partial<ReviewAnnotation> = {},
): ReviewAnnotation {
  return {
    id: "20000000-0000-4000-8000-000000000002",
    message: "The population figure differs from the one in the nations record.",
    record: RECORD,
    author: { id: "30000000-0000-4000-8000-000000000001", displayName: "Benoît" },
    token: { id: "40000000-0000-4000-8000-000000000001", name: "claude" },
    createdAt: "2026-12-17T10:00:00.000Z",
    resolvedAt: null,
    resolvedBy: null,
    ...overrides,
  };
}
