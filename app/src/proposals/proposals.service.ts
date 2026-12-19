import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
} from "@nestjs/common";
import { inArray } from "drizzle-orm";
import {
  proposalContentSchema,
  proposalJustificationSchema,
  scopeAllows,
  type ProposalContent,
} from "@dm/schemas";
import { DB, type Db } from "../database/database.module.js";
import { assets, proposals } from "../database/schema.js";
import {
  EntitiesService,
  validateFields,
} from "../entities/entities.service.js";
import {
  ASSET_REFERENCE_MESSAGE,
  parseAssetReferences,
} from "../assets/asset-references.js";
import type { McpCaller } from "../mcp/mcp-tokens.service.js";

export type ProposalView = {
  id: string;
  entityId: string;
  content: ProposalContent;
  justification: string;
  status: "proposed" | "accepted" | "rejected";
  sourceTokenId: string | null;
  createdBy: string | null;
  createdAt: Date;
};

export type CreateProposalInput = {
  slug: string;
  content: Record<string, unknown>;
  justification: string;
};

/** The `fields_invalid` refusal carries the offending field keys. */
export type FieldsInvalidResponse = {
  code: string;
  message: string;
  issues?: Array<{ path: string; message: string; keys?: string[] }>;
};

/**
 * The offending top-level keys of a refused content — only the keys the
 * proposal itself touches: a record that already violates its template
 * elsewhere is the audit's business, not a reason to refuse a change
 * that does not go near it.
 */
export function offendingFieldKeys(
  issues: Array<{ path: string; keys?: string[] }>,
  touched: Set<string>,
): string[] {
  const offending = new Set<string>();
  for (const issue of issues) {
    for (const key of issue.keys ?? [issue.path.split(".")[0]]) {
      if (touched.has(key)) offending.add(key);
    }
  }
  return [...offending];
}

/**
 * Modification proposals (proposals-and-annotations capability).
 *
 * THE ONLY CREATION PATH — and one half of the double lock
 * (ARCHITECTURE §4): this service checks the caller's scope itself,
 * whatever adapter called it, and it never writes a record. It reads the
 * record to target and validate against it, and inserts its own row.
 */
@Injectable()
export class ProposalsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly entities: EntitiesService,
  ) {}

  async create(
    input: CreateProposalInput,
    actor: McpCaller,
  ): Promise<ProposalView> {
    // Second lock: the scope is verified here, not only by the adapter.
    if (!scopeAllows(actor.scope, "propose")) {
      throw new ForbiddenException({
        code: "mcp_scope_insufficient",
        message: "mcp_scope_insufficient",
      });
    }
    const content = parseContent(input.content);
    if (!proposalJustificationSchema.safeParse(input.justification).success) {
      throw new BadRequestException({
        code: "proposal_justification_invalid",
        message: "proposal_justification_invalid",
      });
    }

    const record = await this.entities.getBySlug(input.slug);
    // The same read-only refusal the application opposes to editing an
    // imported record (srd-catalog-import).
    await this.entities.assertSourceEditable(record, content);

    // The image destinations of the proposed fields, checked on their
    // own: the template validation below stops at the first violation of
    // the MERGED record — one the proposal does not touch must not hide
    // an external image it introduces.
    if (content.fields !== undefined) {
      const { foreign } = parseAssetReferences(content.fields);
      if (foreign.length > 0) {
        throw new BadRequestException({
          code: "fields_invalid",
          message: "fields_invalid",
          issues: foreign.map(({ key }) => ({
            path: key,
            message: ASSET_REFERENCE_MESSAGE,
          })),
        });
      }
    }

    // … and the assets it names must exist: the save path refuses an
    // unknown id (asset_not_found); a proposal leaves the reference for
    // the accept time, so it refuses it now, naming the field.
    if (content.fields !== undefined) {
      const missing = await this.missingAssetFields(content.fields);
      if (missing.length > 0) {
        throw new BadRequestException({
          code: "fields_invalid",
          message: "fields_invalid",
          issues: missing.map((key) => ({
            path: key,
            message: "asset_not_found",
          })),
        });
      }
    }

    // Validated MERGED over the record as it stands: a created proposal
    // is applicable when the DM sees it (the review re-validates at
    // accept time — the record may have moved since).
    if (content.fields !== undefined) {
      const merged = {
        ...((record.fields ?? {}) as Record<string, unknown>),
        ...content.fields,
      };
      try {
        validateFields(record.type, merged);
      } catch (error) {
        if (!(error instanceof BadRequestException)) throw error;
        const response = error.getResponse() as FieldsInvalidResponse;
        const offending = offendingFieldKeys(
          response.issues ?? [],
          new Set(Object.keys(content.fields)),
        );
        if (offending.length > 0) {
          throw new BadRequestException({
            code: "fields_invalid",
            message: "fields_invalid",
            issues: offending.map((key) => ({
              path: key,
              message: "fields_invalid",
            })),
          });
        }
      }
    }

    const [row] = await this.db
      .insert(proposals)
      .values({
        entityId: record.id,
        content,
        justification: input.justification,
        sourceTokenId: actor.tokenId,
        createdBy: actor.accountId,
      })
      .returning();
    // JSONB round-trips as unknown: the stored content is what the
    // schema parsed above.
    return { ...row, content: row.content as ProposalContent };
  }

  /** The proposed fields naming an asset the instance does not hold. */
  private async missingAssetFields(
    fields: Record<string, unknown>,
  ): Promise<string[]> {
    const { assetIds } = parseAssetReferences(fields);
    if (assetIds.length === 0) return [];
    const known = await this.db
      .select({ id: assets.id })
      .from(assets)
      .where(inArray(assets.id, assetIds));
    const knownIds = new Set(known.map((row) => row.id));
    const missingIds = new Set(assetIds.filter((id) => !knownIds.has(id)));
    if (missingIds.size === 0) return [];
    const missingFields: string[] = [];
    // Parsed again field by field, under its own key: the parser tells
    // an asset field from a prose one by it.
    for (const [key, value] of Object.entries(fields)) {
      const { assetIds: named } = parseAssetReferences({ [key]: value });
      if (named.some((id) => missingIds.has(id))) missingFields.push(key);
    }
    return missingFields;
  }
}

function parseContent(raw: Record<string, unknown>): ProposalContent {
  const parsed = proposalContentSchema.safeParse(raw);
  if (!parsed.success) {
    throw new BadRequestException({
      code: "proposal_content_invalid",
      message: "proposal_content_invalid",
    });
  }
  return parsed.data;
}
