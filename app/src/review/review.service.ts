import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { and, desc, eq, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  proposalContentSchema,
  type AccountRef,
  type ReviewAnnotation,
  type ReviewLists,
  type ReviewProposal,
  type ReviewState,
  type TokenRef,
  type UpdateEntityInput,
} from "@dm/schemas";
import { DB, type Db } from "../database/database.module.js";
import { annotations, entities, mcpTokens, proposals, users } from "../database/schema.js";
import { EntitiesService } from "../entities/entities.service.js";

/** The transaction handle a drizzle transaction callback receives. */
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * The decided lists stop here, the most recent decision first: a
 * personal instance decides a handful of items a week, and a record's
 * own lists show that record's complete trail.
 */
export const REVIEW_HISTORY_LIMIT = 100;

/** A proposal row joined with what the review shows beside it. */
type ProposalRow = {
  id: string;
  status: "proposed" | "accepted" | "rejected";
  content: unknown;
  justification: string;
  createdAt: Date;
  decidedAt: Date | null;
  recordId: string;
  recordSlug: string;
  recordTitle: string;
  recordType: string;
  recordPerimeter: "world" | "campaign";
  recordTags: string[];
  recordFields: unknown;
  authorId: string | null;
  authorName: string | null;
  tokenId: string | null;
  tokenName: string | null;
  deciderId: string | null;
  deciderName: string | null;
};

/** An annotation row joined the same way. */
type AnnotationRow = {
  id: string;
  message: string;
  createdAt: Date;
  resolvedAt: Date | null;
  recordId: string;
  recordSlug: string;
  recordTitle: string;
  recordType: string;
  recordPerimeter: "world" | "campaign";
  authorId: string | null;
  authorName: string | null;
  tokenId: string | null;
  tokenName: string | null;
  resolverId: string | null;
  resolverName: string | null;
};

/** What a list covers: what awaits, what was decided, or one record. */
type Scope = ReviewState | { entityId: string };

/**
 * The review of proposals and annotations (proposals-and-annotations
 * capability): the DM's side of the double lock. This service reads the
 * rows a harness created through the two creation services and takes the
 * decisions on them — it is reachable from the session adapter only, and
 * `McpModule` never imports the module that holds it (ARCHITECTURE §7).
 *
 * An acceptance is the manual save of the proposed change: it goes
 * through `EntitiesService.applyUpdate`, the record's own save path,
 * inside one transaction that also records the decision.
 */
@Injectable()
export class ReviewService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly entities: EntitiesService,
  ) {}

  /** The two lists: pending items, or the decided history. */
  async list(state: ReviewState): Promise<ReviewLists> {
    const [proposalRows, annotationRows] =
      state === "pending"
        ? await Promise.all([this.proposalsOf("pending"), this.annotationsOf("pending")])
        : await Promise.all([this.proposalsOf("decided"), this.annotationsOf("decided")]);
    return {
      proposals: proposalRows.map(proposalView),
      annotations: annotationRows.map(annotationView),
    };
  }

  /** One record's proposals and annotations, whatever their state. */
  async listForRecord(slugOrId: string): Promise<ReviewLists> {
    const record = await this.entities.getBySlug(slugOrId);
    const scope = { entityId: record.id };
    const [proposalRows, annotationRows] = await Promise.all([
      this.proposalsOf(scope),
      this.annotationsOf(scope),
    ]);
    return {
      proposals: proposalRows.map(proposalView),
      annotations: annotationRows.map(annotationView),
    };
  }

  /** The number of items awaiting review, per kind. */
  async counts(): Promise<{ proposals: number; annotations: number }> {
    const [proposal] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(proposals)
      .where(eq(proposals.status, "proposed"));
    const [annotation] = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(annotations)
      .where(isNull(annotations.resolvedAt));
    return { proposals: proposal?.count ?? 0, annotations: annotation?.count ?? 0 };
  }

  /**
   * Applies the proposal to its record and marks it accepted, in one
   * transaction: a proposal is never marked accepted without its change
   * applied, and never applied while still awaiting decision. The record
   * is locked first, then the proposal — the order a record deletion
   * takes through the cascade, so the two never wait on each other.
   */
  async accept(proposalId: string, accountId: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [target] = await tx
        .select({ entityId: proposals.entityId })
        .from(proposals)
        .where(eq(proposals.id, proposalId))
        .limit(1);
      if (!target) throw notFound("proposal_not_found");
      await tx
        .select({ id: entities.id })
        .from(entities)
        .where(eq(entities.id, target.entityId))
        .for("update");
      const [proposal] = await tx
        .select()
        .from(proposals)
        .where(eq(proposals.id, proposalId))
        .for("update");
      if (!proposal) throw notFound("proposal_not_found");
      if (proposal.status !== "proposed") {
        throw alreadyDecided("proposal_already_decided");
      }

      await this.entities.applyUpdate(tx, proposal.entityId, await inputOf(tx, proposal));
      await tx
        .update(proposals)
        .set({ status: "accepted", decidedAt: new Date(), decidedBy: accountId })
        .where(eq(proposals.id, proposalId));
    });
  }

  /** Marks the proposal rejected; the record is not touched. */
  async reject(proposalId: string, accountId: string): Promise<void> {
    const [row] = await this.db
      .update(proposals)
      .set({ status: "rejected", decidedAt: new Date(), decidedBy: accountId })
      .where(and(eq(proposals.id, proposalId), eq(proposals.status, "proposed")))
      .returning({ id: proposals.id });
    if (!row) await this.assertAwaiting(proposalId);
  }

  /** Marks the annotation resolved; the record is not touched. */
  async resolve(annotationId: string, accountId: string): Promise<void> {
    const [row] = await this.db
      .update(annotations)
      .set({ resolvedAt: new Date(), resolvedBy: accountId })
      .where(and(eq(annotations.id, annotationId), isNull(annotations.resolvedAt)))
      .returning({ id: annotations.id });
    if (!row) await this.assertUnresolved(annotationId);
  }

  /** Why a conditional update matched nothing: the item is unknown, or
   * it no longer awaits a decision. */
  private async assertAwaiting(proposalId: string): Promise<never> {
    const [row] = await this.db
      .select({ status: proposals.status })
      .from(proposals)
      .where(eq(proposals.id, proposalId));
    throw row ? alreadyDecided("proposal_already_decided") : notFound("proposal_not_found");
  }

  private async assertUnresolved(annotationId: string): Promise<never> {
    const [row] = await this.db
      .select({ id: annotations.id })
      .from(annotations)
      .where(eq(annotations.id, annotationId));
    throw row ? alreadyDecided("annotation_already_resolved") : notFound("annotation_not_found");
  }

  private async proposalsOf(scope: Scope): Promise<ProposalRow[]> {
    const author = alias(users, "author");
    const decider = alias(users, "decider");
    const query = this.db
      .select({
        id: proposals.id,
        status: proposals.status,
        content: proposals.content,
        justification: proposals.justification,
        createdAt: proposals.createdAt,
        decidedAt: proposals.decidedAt,
        recordId: entities.id,
        recordSlug: entities.slug,
        recordTitle: entities.title,
        recordType: entities.type,
        recordPerimeter: entities.perimeter,
        recordTags: entities.tags,
        recordFields: entities.fields,
        authorId: author.id,
        authorName: author.displayName,
        tokenId: mcpTokens.id,
        tokenName: mcpTokens.name,
        deciderId: decider.id,
        deciderName: decider.displayName,
      })
      .from(proposals)
      .innerJoin(entities, eq(proposals.entityId, entities.id))
      .leftJoin(author, eq(proposals.createdBy, author.id))
      .leftJoin(mcpTokens, eq(proposals.sourceTokenId, mcpTokens.id))
      .leftJoin(decider, eq(proposals.decidedBy, decider.id));
    if (typeof scope === "object") {
      return query
        .where(eq(proposals.entityId, scope.entityId))
        .orderBy(desc(proposals.createdAt));
    }
    if (scope === "pending") {
      return query.where(eq(proposals.status, "proposed")).orderBy(desc(proposals.createdAt));
    }
    return query
      .where(ne(proposals.status, "proposed"))
      .orderBy(desc(proposals.decidedAt))
      .limit(REVIEW_HISTORY_LIMIT);
  }

  private async annotationsOf(scope: Scope): Promise<AnnotationRow[]> {
    const author = alias(users, "author");
    const resolver = alias(users, "resolver");
    const query = this.db
      .select({
        id: annotations.id,
        message: annotations.message,
        createdAt: annotations.createdAt,
        resolvedAt: annotations.resolvedAt,
        recordId: entities.id,
        recordSlug: entities.slug,
        recordTitle: entities.title,
        recordType: entities.type,
        recordPerimeter: entities.perimeter,
        authorId: author.id,
        authorName: author.displayName,
        tokenId: mcpTokens.id,
        tokenName: mcpTokens.name,
        resolverId: resolver.id,
        resolverName: resolver.displayName,
      })
      .from(annotations)
      .innerJoin(entities, eq(annotations.entityId, entities.id))
      .leftJoin(author, eq(annotations.createdBy, author.id))
      .leftJoin(mcpTokens, eq(annotations.sourceTokenId, mcpTokens.id))
      .leftJoin(resolver, eq(annotations.resolvedBy, resolver.id));
    if (typeof scope === "object") {
      return query
        .where(eq(annotations.entityId, scope.entityId))
        .orderBy(desc(annotations.createdAt));
    }
    if (scope === "pending") {
      return query
        .where(isNull(annotations.resolvedAt))
        .orderBy(desc(annotations.createdAt));
    }
    return query
      .where(isNotNull(annotations.resolvedAt))
      .orderBy(desc(annotations.resolvedAt))
      .limit(REVIEW_HISTORY_LIMIT);
  }
}

/**
 * The proposal's content as a save input: the title and the tags it
 * names, and its fields merged over the record as it stands — the merge
 * the creation validated, so a partial proposal touches only what it
 * names.
 */
async function inputOf(
  tx: Tx,
  proposal: { entityId: string; content: unknown },
): Promise<UpdateEntityInput> {
  const content = proposalContentSchema.parse(proposal.content);
  let fields: Record<string, unknown> | undefined;
  if (content.fields !== undefined) {
    const [record] = await tx
      .select({ fields: entities.fields })
      .from(entities)
      .where(eq(entities.id, proposal.entityId));
    fields = { ...((record?.fields ?? {}) as Record<string, unknown>), ...content.fields };
  }
  return {
    ...(content.title !== undefined ? { title: content.title } : {}),
    ...(content.tags !== undefined ? { tags: content.tags } : {}),
    ...(fields !== undefined ? { fields } : {}),
  };
}

function accountOf(id: string | null, displayName: string | null): AccountRef | null {
  return id === null ? null : { id, displayName: displayName ?? "" };
}

function tokenOf(id: string | null, name: string | null): TokenRef | null {
  return id === null ? null : { id, name: name ?? "" };
}

function proposalView(row: ProposalRow): ReviewProposal {
  const content = proposalContentSchema.parse(row.content);
  const stored = (row.recordFields ?? {}) as Record<string, unknown>;
  const fields: Record<string, unknown> = {};
  for (const key of Object.keys(content.fields ?? {})) {
    if (key in stored) fields[key] = stored[key];
  }
  return {
    id: row.id,
    status: row.status,
    content,
    justification: row.justification,
    record: {
      id: row.recordId,
      slug: row.recordSlug,
      title: row.recordTitle,
      type: row.recordType,
      perimeter: row.recordPerimeter,
    },
    current: { title: row.recordTitle, tags: row.recordTags, fields },
    author: accountOf(row.authorId, row.authorName),
    token: tokenOf(row.tokenId, row.tokenName),
    createdAt: row.createdAt.toISOString(),
    decidedAt: row.decidedAt?.toISOString() ?? null,
    decidedBy: accountOf(row.deciderId, row.deciderName),
  };
}

function annotationView(row: AnnotationRow): ReviewAnnotation {
  return {
    id: row.id,
    message: row.message,
    record: {
      id: row.recordId,
      slug: row.recordSlug,
      title: row.recordTitle,
      type: row.recordType,
      perimeter: row.recordPerimeter,
    },
    author: accountOf(row.authorId, row.authorName),
    token: tokenOf(row.tokenId, row.tokenName),
    createdAt: row.createdAt.toISOString(),
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
    resolvedBy: accountOf(row.resolverId, row.resolverName),
  };
}

function notFound(code: "proposal_not_found" | "annotation_not_found"): NotFoundException {
  return new NotFoundException({ code, message: code });
}

function alreadyDecided(
  code: "proposal_already_decided" | "annotation_already_resolved",
): ConflictException {
  return new ConflictException({ code, message: code });
}
