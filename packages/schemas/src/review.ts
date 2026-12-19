import { z } from "zod";
import { perimeters } from "./entities.js";
import { proposalContentSchema } from "./mcp.js";

/**
 * The review (proposals-and-annotations capability): what the DM sees
 * of the proposals and annotations a harness created, and the shape of
 * the decisions taken on them. The lists are the wire contract of
 * `/api/review` and `/api/records/:slug/review` — the application builds
 * them, the PWA reads them.
 */

/** The two lists the review serves: what awaits, or what was decided. */
export const reviewStates = ["pending", "decided"] as const;
export type ReviewState = (typeof reviewStates)[number];

/** The outcome of a proposal; `proposed` means it still awaits. */
export const proposalStatuses = ["proposed", "accepted", "rejected"] as const;
export const proposalStatusSchema = z.enum(proposalStatuses);
export type ProposalStatus = (typeof proposalStatuses)[number];

/** An account as the review names it. */
const accountRefSchema = z.object({ id: z.uuid(), displayName: z.string() });
export type AccountRef = z.infer<typeof accountRefSchema>;

/** A token as the review names it: the harness an item came through. */
const tokenRefSchema = z.object({ id: z.uuid(), name: z.string() });
export type TokenRef = z.infer<typeof tokenRefSchema>;

/** The record an item is about — what the DM needs to open it. */
const recordRefSchema = z.object({
  id: z.uuid(),
  slug: z.string(),
  title: z.string(),
  type: z.string(),
  perimeter: z.enum(perimeters),
});
export type RecordRef = z.infer<typeof recordRefSchema>;

export const reviewProposalSchema = z.object({
  id: z.uuid(),
  status: proposalStatusSchema,
  /** What the harness proposed, in the edit form's vocabulary. */
  content: proposalContentSchema,
  justification: z.string(),
  record: recordRefSchema,
  /**
   * The record as it stands, for what the content touches: its title,
   * its tags, and the stored value of each field key the content sets
   * (a key the record does not hold is absent).
   */
  current: z.object({
    title: z.string(),
    tags: z.array(z.string()),
    fields: z.record(z.string(), z.unknown()),
  }),
  /** The account that created it — null once that account is deleted. */
  author: accountRefSchema.nullable(),
  /** The token it came through — null once that token is deleted. */
  token: tokenRefSchema.nullable(),
  createdAt: z.iso.datetime(),
  /** Null while the proposal awaits decision; set with the status. */
  decidedAt: z.iso.datetime().nullable(),
  decidedBy: accountRefSchema.nullable(),
});
export type ReviewProposal = z.infer<typeof reviewProposalSchema>;

export const reviewAnnotationSchema = z.object({
  id: z.uuid(),
  message: z.string(),
  record: recordRefSchema,
  author: accountRefSchema.nullable(),
  token: tokenRefSchema.nullable(),
  createdAt: z.iso.datetime(),
  /** Null while the annotation is unresolved. */
  resolvedAt: z.iso.datetime().nullable(),
  resolvedBy: accountRefSchema.nullable(),
});
export type ReviewAnnotation = z.infer<typeof reviewAnnotationSchema>;

/** The answer of both review reads: the two lists, each most recent first. */
export const reviewListsSchema = z.object({
  proposals: z.array(reviewProposalSchema),
  annotations: z.array(reviewAnnotationSchema),
});
export type ReviewLists = z.infer<typeof reviewListsSchema>;

/** The number of items awaiting review, per kind. */
export const reviewCountsSchema = z.object({
  proposals: z.number().int().nonnegative(),
  annotations: z.number().int().nonnegative(),
});
export type ReviewCounts = z.infer<typeof reviewCountsSchema>;
