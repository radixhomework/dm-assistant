import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
} from "@nestjs/common";
import { annotationMessageSchema, scopeAllows } from "@dm/schemas";
import { DB, type Db } from "../database/database.module.js";
import { annotations } from "../database/schema.js";
import { EntitiesService } from "../entities/entities.service.js";
import type { McpCaller } from "../mcp/mcp-tokens.service.js";

export type AnnotationView = {
  id: string;
  entityId: string;
  kind: string;
  message: string;
  sourceTokenId: string | null;
  createdBy: string | null;
  createdAt: Date;
  resolvedAt: Date | null;
};

export type CreateAnnotationInput = { slug: string; message: string };

/**
 * Coherence annotations (proposals-and-annotations capability).
 *
 * THE ONLY CREATION PATH — and one half of the double lock
 * (ARCHITECTURE §4): this service checks the caller's scope itself,
 * whatever adapter called it, and it never writes a record. An
 * annotation flags an inconsistency; resolving it is the DM's act.
 */
@Injectable()
export class AnnotationsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly entities: EntitiesService,
  ) {}

  async create(
    input: CreateAnnotationInput,
    actor: McpCaller,
  ): Promise<AnnotationView> {
    // Second lock: the scope is verified here, not only by the adapter.
    if (!scopeAllows(actor.scope, "annotate")) {
      throw new ForbiddenException({
        code: "mcp_scope_insufficient",
        message: "mcp_scope_insufficient",
      });
    }
    const message = annotationMessageSchema.safeParse(input.message);
    if (!message.success) {
      throw new BadRequestException({
        code: "annotation_message_invalid",
        message: "annotation_message_invalid",
      });
    }

    const record = await this.entities.getBySlug(input.slug);

    const [row] = await this.db
      .insert(annotations)
      .values({
        entityId: record.id,
        kind: "coherence",
        message: message.data,
        sourceTokenId: actor.tokenId,
        createdBy: actor.accountId,
      })
      .returning();
    return row;
  }
}

