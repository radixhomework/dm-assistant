import { describe, expect, it } from "vitest";
import {
  proposalStatuses,
  reviewAnnotationSchema,
  reviewCountsSchema,
  reviewListsSchema,
  reviewProposalSchema,
  reviewStates,
} from "./index.js";

const record = {
  id: "9a4f0c1e-2b3d-4e5f-8a6b-7c8d9e0f1a2b",
  slug: "waterdeep",
  title: "Waterdeep",
  type: "places",
  perimeter: "world",
};

const pendingProposal = {
  id: "6f1c0d1e-0000-4000-8000-000000000001",
  status: "proposed",
  content: { fields: { public_description: "The Jewel of the North." } },
  justification: "The text contradicts the nations record.",
  record,
  current: {
    title: "Waterdeep",
    tags: ["voyage"],
    fields: { public_description: "A city on the Sword Coast." },
  },
  author: { id: "6f1c0d1e-0000-4000-8000-000000000002", displayName: "DM" },
  token: { id: "6f1c0d1e-0000-4000-8000-000000000003", name: "claude" },
  createdAt: "2026-12-19T14:00:00.000Z",
  decidedAt: null,
  decidedBy: null,
};

describe("review item views", () => {
  it("reads a pending proposal with its author and token", () => {
    expect(reviewProposalSchema.parse(pendingProposal)).toEqual(pendingProposal);
  });

  it("reads a pending item whose token and author are gone", () => {
    const orphaned = { ...pendingProposal, author: null, token: null };
    expect(reviewProposalSchema.parse(orphaned)).toEqual(orphaned);
    expect(
      reviewAnnotationSchema.parse({
        id: pendingProposal.id,
        message: "A flag.",
        record,
        author: null,
        token: null,
        createdAt: pendingProposal.createdAt,
        resolvedAt: null,
        resolvedBy: null,
      }),
    ).toMatchObject({ author: null, token: null, resolvedAt: null });
  });

  it("reads a decided proposal and a resolved annotation with their decider", () => {
    const decider = { id: "6f1c0d1e-0000-4000-8000-000000000004", displayName: "Benoît" };
    const accepted = {
      ...pendingProposal,
      status: "accepted",
      decidedAt: "2026-12-19T15:00:00.000Z",
      decidedBy: decider,
    };
    expect(reviewProposalSchema.parse(accepted)).toEqual(accepted);
    const resolved = {
      id: pendingProposal.id,
      message: "A flag.",
      record,
      author: pendingProposal.author,
      token: pendingProposal.token,
      createdAt: pendingProposal.createdAt,
      resolvedAt: "2026-12-19T15:00:00.000Z",
      resolvedBy: decider,
    };
    expect(reviewAnnotationSchema.parse(resolved)).toEqual(resolved);
  });

  it("refuses a status outside the three and a record outside the perimeters", () => {
    expect(reviewProposalSchema.safeParse({ ...pendingProposal, status: "applied" }).success).toBe(false);
    expect(
      reviewProposalSchema.safeParse({
        ...pendingProposal,
        record: { ...record, perimeter: "multiverse" },
      }).success,
    ).toBe(false);
    expect(proposalStatuses).toEqual(["proposed", "accepted", "rejected"]);
  });

  it("refuses an empty content — a proposal always changes something", () => {
    expect(reviewProposalSchema.safeParse({ ...pendingProposal, content: {} }).success).toBe(false);
  });
});

describe("review lists and counts", () => {
  it("reads the two lists of an answer, empty or not", () => {
    expect(reviewListsSchema.parse({ proposals: [], annotations: [] })).toEqual({
      proposals: [],
      annotations: [],
    });
    expect(reviewListsSchema.parse({ proposals: [pendingProposal], annotations: [] }).proposals).toHaveLength(1);
    expect(reviewStates).toEqual(["pending", "decided"]);
  });

  it("reads the counts of what awaits, and refuses a negative one", () => {
    expect(reviewCountsSchema.parse({ proposals: 0, annotations: 2 })).toEqual({
      proposals: 0,
      annotations: 2,
    });
    expect(reviewCountsSchema.safeParse({ proposals: -1, annotations: 2 }).success).toBe(false);
  });
});
