import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { and, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import { assetReferences, assets, catalogSources, entities, mentions, relationships } from "../database/schema.js";
import {
  catalogTypes,
  dmAuthoredCatalogKeys,
  proseFieldKeys,
  templateSchemaOf,
  type CreateEntityInput,
  type PlayStatus,
  type UpdateEntityInput,
  withSlugPrefix,
} from "@dm/schemas";
import { ASSET_REFERENCE_MESSAGE, parseAssetReferences } from "../assets/asset-references.js";
import type { Db } from "../database/database.module.js";
import { DB } from "../database/database.module.js";
import { isUniqueViolation } from "../database/unique-violation.js";
import { buildSearchVector, extractSearchableText } from "../search/search-index.js";
import { CatalogSourcesService } from "../catalog-sources/sources.service.js";

/** The transaction handle a drizzle transaction callback receives. */
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * Tag normalization on save (record-tags capability): trimmed,
 * lowercased, internal whitespace collapsed, empty entries dropped,
 * deduplicated keeping the first occurrence. Pure function — shared by
 * the write path and the tag management actions.
 */
export function normalizeTags(tags: string[] | undefined | null): string[] {
  const normalized: string[] = [];
  for (const tag of tags ?? []) {
    const value = tag.trim().replaceAll(/\s+/g, " ").toLowerCase();
    if (value.length > 0 && !normalized.includes(value)) {
      normalized.push(value);
    }
  }
  return normalized;
}
import { RelationshipsService } from "../relationships/relationships.service.js";

export type EntityRow = typeof entities.$inferSelect;

/** A `type` query parameter: one template type or a comma-separated
 * list of them (reference pickers may span several templates). */
function parseTypeFilter(type: string | undefined): string[] {
  return (type ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}

export type TrackingView = {
  id: string;
  slug: string;
  title: string;
  status: PlayStatus;
  children: TrackingView[];
};

@Injectable()
export class EntitiesService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly relationships: RelationshipsService,
    private readonly sources: CatalogSourcesService,
  ) {}

  async create(input: CreateEntityInput, createdBy?: string): Promise<EntityRow> {
    const fields = validateFields(input.type, input.fields ?? {});
    // A campaign, a chapter or a scene lives under `<type>-<slug>` whatever
    // adapter sends it (records-hierarchy spec): the creation forms pre-fill
    // the prefix, the service guarantees it.
    const slug = withSlugPrefix(input.type, input.slug);
    try {
      // The record, its mention set and its search vector commit
      // together: a failed mention insert rolls the record back instead
      // of stranding it.
      return await this.db.transaction(async (tx) => {
        // Catalog provenance (srd-catalog-import decision 4): UI
        // creation always binds the built-in Internal source — the
        // client cannot declare external provenance, only the import
        // binds external sources. Non-catalog records carry none.
        const sourceId = (catalogTypes as readonly string[]).includes(input.type)
          ? (await this.sources.internal()).id
          : null;
        const [row] = await tx
          .insert(entities)
          .values({
            ...input,
            slug,
            tags: normalizeTags(input.tags),
            fields,
            searchVector: buildSearchVector(input.title, extractSearchableText(fields)),
            createdBy: createdBy ?? null,
            sourceId,
          })
          .returning();
        await this.replaceMentions(tx, row.id, fields);
        await this.replaceAssetReferences(tx, row.id, fields);
        return row;
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(`Slug '${slug}' already exists`);
      }
      throw error;
    }
  }

  /**
   * Resolves a record by its slug **or** its uuid: the routes are
   * uuid-addressed while prose mentions and the mentions table stay
   * slug-keyed, so both identifiers must reach every endpoint.
   */
  async getBySlug(slugOrId: string): Promise<EntityRow> {
    const [row] = await this.db
      .select()
      .from(entities)
      .where(
        or(eq(entities.slug, slugOrId), sql`${entities.id}::text = ${slugOrId}`),
      );
    if (!row) {
      throw new NotFoundException(`Record '${slugOrId}' not found`);
    }
    return row;
  }

  async list(filters?: {
    perimeter?: "world" | "campaign";
    /** One template type or a comma-separated list of them. */
    type?: string;
  }): Promise<EntityRow[]> {
    const conditions = [];
    if (filters?.perimeter) {
      conditions.push(eq(entities.perimeter, filters.perimeter));
    }
    const types = parseTypeFilter(filters?.type);
    if (types.length === 1) {
      conditions.push(eq(entities.type, types[0]));
    } else if (types.length > 1) {
      conditions.push(inArray(entities.type, types));
    }
    return this.db
      .select()
      .from(entities)
      .where(conditions.length > 0 ? and(...conditions) : or())
      .orderBy(entities.type, entities.title);
  }

  async update(slug: string, input: UpdateEntityInput): Promise<EntityRow> {
    // The row read, its lock and the write share one transaction: a
    // concurrent partial save (title-only vs fields-only) must never
    // build the search vector from a stale read (CodeRabbit round-1
    // review — the vector followed fields the write no longer carries).
    return this.db.transaction(async (tx) => {
      // The route addresses the record by its slug or by its uuid.
      const [existing] = await tx
        .select()
        .from(entities)
        .where(or(eq(entities.slug, slug), sql`${entities.id}::text = ${slug}`))
        .for("update");
      if (!existing) {
        throw new NotFoundException(`Record '${slug}' not found`);
      }
      return this.applyUpdate(tx, existing, input);
    });
  }

  /**
   * The save path, on a row the caller holds locked in its transaction:
   * the read-only guard, the validation, the write, and the sets that
   * follow the saved fields (mentions, asset references). The row comes
   * in rather than an identifier — the save never resolves one itself,
   * so a record whose slug spells another's uuid is never a candidate.
   * `update` is the HTTP adapter's entry; the review service runs the
   * same path inside the transaction that records an accepted proposal.
   */
  async applyUpdate(
    tx: Tx,
    existing: EntityRow,
    input: UpdateEntityInput,
  ): Promise<EntityRow> {
    // Source-data read-only guard (srd-catalog-import decision 5): a
    // record bound to an external source changes only through a
    // re-import — the DM-authored fields stay editable.
    await this.assertSourceEditable(existing, input);
    const fields =
      input.fields === undefined
        ? undefined
        : validateFields(existing.type, input.fields);
    // The search vector follows title AND field text: recompute when
    // either is written (a tags-only write leaves it untouched).
    const searchVector =
      input.title !== undefined || fields !== undefined
        ? buildSearchVector(
            input.title ?? existing.title,
            extractSearchableText(fields ?? existing.fields),
          )
        : undefined;
    const [row] = await tx
      .update(entities)
      .set({
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.tags !== undefined ? { tags: normalizeTags(input.tags) } : {}),
        ...(fields !== undefined ? { fields } : {}),
        ...(searchVector !== undefined ? { searchVector } : {}),
        updatedAt: new Date(),
      })
      .where(eq(entities.id, existing.id))
      .returning();
    // Mentions rebuild from the fields as saved (the payload always
    // carries the full fields object when provided). Asset references
    // rebuild only when the fields are written — a title-only save
    // leaves the stored reference set untouched.
    await this.replaceMentions(tx, row.id, row.fields as Record<string, unknown>);
    if (fields !== undefined) {
      await this.replaceAssetReferences(tx, row.id, fields);
    }
    return row;
  }

  /**
   * Source-data read-only guard (srd-catalog-import spec): a catalog
   * record bound to an EXTERNAL source changes only through a
   * re-import — updates touching its source-derived fields (title,
   * tags, every field value the dataset provided), or requesting its
   * deletion, are refused with a stable code. The DM-authored fields
   * (Pitch, Private description) stay editable so the imported sheet is
   * not a dead end, and a write that changes nothing (a form carrying
   * the stored values back) is a no-op, not an offense. Internal-source
   * records stay fully editable.
   */
  async assertSourceEditable(
    existing: EntityRow,
    input: UpdateEntityInput,
  ): Promise<void> {
    if (existing.sourceId === null || (await this.isInternalSource(existing.sourceId))) {
      return;
    }
    if (input.title !== undefined && input.title !== existing.title) {
      throwSourceReadonly();
    }
    if (
      input.tags !== undefined &&
      !jsonEquals(normalizeTags(input.tags), existing.tags)
    ) {
      throwSourceReadonly();
    }
    if (input.fields !== undefined) {
      const previous = (existing.fields ?? {}) as Record<string, unknown>;
      for (const [key, value] of Object.entries(input.fields)) {
        if ((dmAuthoredCatalogKeys as readonly string[]).includes(key)) continue;
        if (!jsonEquals(value, previous[key])) {
          throwSourceReadonly();
        }
      }
    }
  }

  /** Deletion guard: an imported record is reference data — it leaves
   * the instance only through its source lifecycle, never per-record. */
  private async assertDeletable(existing: EntityRow): Promise<void> {
    if (existing.sourceId !== null && !(await this.isInternalSource(existing.sourceId))) {
      throwSourceReadonly();
    }
  }

  /** The internal flag of a source id (null provenance = no guard). */
  private async isInternalSource(sourceId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ internal: catalogSources.internal })
      .from(catalogSources)
      .where(eq(catalogSources.id, sourceId))
      .limit(1);
    return row?.internal ?? false;
  }

  /**
   * Replace-all: the mention set of a record is exactly the mentions of
   * its prose field values (descriptions, running notes…).
   */
  private async replaceMentions(
    tx: Tx,
    entityId: string,
    fields: Record<string, unknown>,
  ): Promise<void> {
    const proseText = Object.entries(fields)
      .filter(([key, value]) => proseFieldKeys.has(key) && typeof value === "string")
      .map(([, value]) => value as string)
      .join("\n");
    const slugs = parseMentionSlugs(proseText);
    await tx.delete(mentions).where(eq(mentions.entityId, entityId));
    if (slugs.length > 0) {
      await tx.insert(mentions).values(slugs.map((slug) => ({ entityId, targetSlug: slug })));
    }
  }

  /**
   * Replace-all (assets change, decision 7): the asset reference set of
   * a record is exactly what its fields reference — asset-typed field
   * values and image destinations in prose — parsed on every fields
   * write, delete-then-insert like mentions, in the same transaction.
   */
  private async replaceAssetReferences(
    tx: Tx,
    entityId: string,
    fields: Record<string, unknown>,
  ): Promise<void> {
    await writeAssetReferences(tx, entityId, fields);
  }

  /**
   * The campaign owning a record: the record itself for a campaign,
   * otherwise the campaign found by walking the child→parent links
   * (chapter → campaign, scene → chapter → campaign). Bounded walk;
   * null for world-perimeter records or unattached ones.
   */
  async campaignOf(
    record: EntityRow,
  ): Promise<{ id: string; slug: string; title: string } | null> {
    if (record.type === "campaign") {
      return { id: record.id, slug: record.slug, title: record.title };
    }
    let current: { id: string } = record;
    for (let depth = 0; depth < 4; depth += 1) {
      const [parent] = await this.db
        .select({
          id: entities.id,
          slug: entities.slug,
          title: entities.title,
          type: entities.type,
        })
        .from(relationships)
        .innerJoin(entities, eq(relationships.toId, entities.id))
        .where(eq(relationships.fromId, current.id))
        .limit(1);
      if (!parent) return null;
      if (parent.type === "campaign") {
        return { id: parent.id, slug: parent.slug, title: parent.title };
      }
      current = parent;
    }
    return null;
  }

  /**
   * Outgoing references of a record, grouped by relationship kind (the
   * reference field key), each target carrying its slug and current title.
   */
  async referencesOf(
    slug: string,
  ): Promise<
    Record<
      string,
      Array<{ id: string; slug: string; title: string; type: string }>
    >
  > {
    const record = await this.getBySlug(slug);
    const rows = await this.db
      .select({
        kind: relationships.kind,
        id: entities.id,
        slug: entities.slug,
        title: entities.title,
        type: entities.type,
      })
      .from(relationships)
      .innerJoin(entities, eq(relationships.toId, entities.id))
      .where(eq(relationships.fromId, record.id));
    const grouped: Record<
      string,
      Array<{ id: string; slug: string; title: string; type: string }>
    > = {};
    for (const row of rows) {
      const targets = grouped[row.kind] ?? [];
      targets.push({
        id: row.id,
        slug: row.slug,
        title: row.title,
        type: row.type,
      });
      grouped[row.kind] = targets;
    }
    return grouped;
  }

  /**
   * Backlinks of a record (records-editor spec, backlinks section):
   * reverse typed references grouped by the referencing field, plus
   * incoming mentions.
   */
  async backlinksOf(
    slug: string,
  ): Promise<{
    fields: Record<
      string,
      Array<{ id: string; slug: string; title: string; type: string; perimeter: string }>
    >;
    mentions: Array<{
      id: string;
      slug: string;
      title: string;
      type: string;
      perimeter: string;
    }>;
  }> {
    const record = await this.getBySlug(slug);
    const rows = await this.db
      .select({
        kind: relationships.kind,
        id: entities.id,
        slug: entities.slug,
        title: entities.title,
        type: entities.type,
        perimeter: entities.perimeter,
      })
      .from(relationships)
      .innerJoin(entities, eq(relationships.fromId, entities.id))
      .where(eq(relationships.toId, record.id));
    const fields: Record<
      string,
      Array<{ id: string; slug: string; title: string; type: string; perimeter: string }>
    > = {};
    for (const row of rows) {
      const targets = fields[row.kind] ?? [];
      targets.push({
        id: row.id,
        slug: row.slug,
        title: row.title,
        type: row.type,
        perimeter: row.perimeter,
      });
      fields[row.kind] = targets;
    }
    const mentionRows = await this.db
      .select({
        id: entities.id,
        slug: entities.slug,
        title: entities.title,
        type: entities.type,
        perimeter: entities.perimeter,
      })
      .from(mentions)
      .innerJoin(entities, eq(mentions.entityId, entities.id))
      .where(eq(mentions.targetSlug, record.slug));
    return { fields, mentions: mentionRows };
  }

  async delete(slug: string): Promise<void> {
    const existing = await this.getBySlug(slug);
    // Source-data read-only guard (decision 5): imported reference data
    // is not deletable per-record.
    await this.assertDeletable(existing);
    await this.relationships.assertNoChildren(existing.id);
    await this.db.delete(entities).where(eq(entities.id, existing.id));
  }

  /**
   * Title autocomplete for mentions (PRE-SPEC.md §6): trigram-backed
   * ILIKE over title and slug, newest-relevant first, capped at 10.
   */
  async autocomplete(
    query: string,
    type?: string,
  ): Promise<Array<{ slug: string; title: string; type: string }>> {
    // Escape ILIKE wildcards so the query matches literally.
    const literal = query.replaceAll(/[%_\\]/g, String.raw`\$&`);
    const conditions = [
      or(ilike(entities.title, `%${literal}%`), ilike(entities.slug, `%${literal}%`)),
    ];
    const types = parseTypeFilter(type);
    if (types.length === 1) {
      conditions.push(eq(entities.type, types[0]));
    } else if (types.length > 1) {
      conditions.push(inArray(entities.type, types));
    }
    return this.db
      .select({ slug: entities.slug, title: entities.title, type: entities.type })
      .from(entities)
      .where(and(...conditions))
      .orderBy(desc(sql`similarity(${entities.title}, ${query})`))
      .limit(10);
  }

  /** Play tracking with upward aggregation (PRE-SPEC.md §5, rule 9).
   * The fold is recursive: a Campaign folds its Chapters' own aggregated
   * statuses, which fold their Scenes — a leaf keeps its explicit status. */
  async tracking(slug: string, seen: Set<string> = new Set()): Promise<TrackingView> {
    if (seen.has(slug)) {
      return { id: slug, slug, title: "", status: "not_played", children: [] };
    }
    seen.add(slug);
    const record = await this.getBySlug(slug);
    const childKind = childKindOf(record.type);
    if (!childKind) {
      return {
        id: record.id,
        slug,
        title: record.title,
        status: this.statusOf(record.fields),
        children: [],
      };
    }

    const children = await this.relationships.listChildren(slug, childKind);
    // Full recursive subtree: chapters carry their scenes (the campaign
    // tree sidebar renders down to the scenes level).
    const childViews = await Promise.all(
      children.map((child) => this.tracking(child.slug, seen)),
    );
    return {
      id: record.id,
      slug,
      title: record.title,
      status: foldStatuses(childViews.map((c) => c.status)),
      children: childViews,
    };
  }

  statusOf(fields: unknown): PlayStatus {
    const record = (fields ?? {}) as Record<string, unknown>;
    if (record["play_status"] === "in_progress") return "in_progress";
    if (record["play_status"] === "played") return "played";
    return "not_played";
  }
}

/**
 * Three-state fold: all children played means played; any child played
 * or in progress means in progress (work has started); otherwise not
 * played (PRE-SPEC.md §5, rule 9).
 */
export function foldStatuses(statuses: PlayStatus[]): PlayStatus {
  if (statuses.length === 0) return "not_played";
  if (statuses.every((status) => status === "played")) return "played";
  if (statuses.some((status) => status !== "not_played")) return "in_progress";
  return "not_played";
}

/** The hierarchy field key a parent type receives children through
 * (records-editor decision 8): a campaign gathers its chapters through
 * the children's `campaign` field, a chapter its scenes. */
function childKindOf(type: string): "campaign" | "chapter" | null {
  if (type === "campaign") return "campaign";
  if (type === "chapter") return "chapter";
  return null;
}

/**
 * Replace-all (assets change, decision 7): the asset reference set of
 * a record is exactly what its fields reference — delete-then-insert in
 * the caller's transaction. The existence check runs first so an
 * unknown id refuses with `asset_not_found` and the rollback leaves the
 * stored record unchanged (the FK RESTRICT is the backstop). Shared by
 * the record save path and the catalog import writer, which replaces
 * the descriptions and mentions of an imported record and must keep the
 * reference set exactly as truthful.
 */
export async function writeAssetReferences(
  tx: Tx,
  entityId: string,
  fields: Record<string, unknown>,
): Promise<void> {
  const { assetIds } = parseAssetReferences(fields);
  if (assetIds.length > 0) {
    // The rows are held for share until the transaction ends: a deletion
    // running meanwhile waits for this write instead of breaking its
    // insert with a foreign-key error, and one that landed first answers
    // `asset_not_found` here, as any unknown id does (PR review of
    // 2026-12-11).
    const known = await tx
      .select({ id: assets.id })
      .from(assets)
      .where(inArray(assets.id, assetIds))
      .for("share");
    const knownIds = new Set(known.map((row) => row.id));
    if (assetIds.some((id) => !knownIds.has(id))) {
      throw new BadRequestException({
        code: "asset_not_found",
        message: "asset_not_found",
      });
    }
  }
  await tx.delete(assetReferences).where(eq(assetReferences.entityId, entityId));
  if (assetIds.length > 0) {
    await tx
      .insert(assetReferences)
      .values(assetIds.map((assetId) => ({ entityId, assetId })));
  }
}

/**
 * Template-schema validation of the fields JSONB (template-schemas
 * capability): unknown record types keep the P1 structural validation.
 * Reference fields live in the relationships table, never in fields.
 */
/**
 * Extracts @slug mentions from prose text (PRE-SPEC.md §6): the @
 * must start a word (preceded by space, punctuation or line start — an
 * email like user@example.com never triggers) and the slug follows the
 * slug charset until a separator. Deduplicated, order-preserved.
 */
export function parseMentionSlugs(text: string): string[] {
  const found: string[] = [];
  for (const [, slug] of text.matchAll(/(?:^|[^a-zA-Z0-9-])@([a-z0-9-]+)(?=$|[^a-zA-Z0-9-])/g)) {
    if (!found.includes(slug)) found.push(slug);
  }
  return found;
}

/**
 * The only accepted image destination (assets change, decision 7):
 * asset-typed fields are validated by the strict reference schema; a
 * prose field carrying an image whose destination is not an asset path
 * refuses the save with the field named. Links to external sites are
 * unaffected — an external image is referenced by a link, never
 * embedded.
 */

export function validateFields(
  type: string,
  fields: Record<string, unknown>,
): Record<string, unknown> {
  const template = templateSchemaOf(type);
  if (!template) return fields;
  const parsed = template.fields.safeParse(fields);
  if (!parsed.success) {
    throw new BadRequestException({
      code: "fields_invalid",
      message: "fields_invalid",
      issues: parsed.error.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
        // An unrecognized-keys issue sits at the root and names the
        // keys it refuses — carried along so a caller can tell which
        // keys are its own doing.
        ...(issue.code === "unrecognized_keys" ? { keys: issue.keys } : {}),
      })),
    });
  }
  const result = parsed.data as Record<string, unknown>;
  const { foreign } = parseAssetReferences(result);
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
  return result;
}

/**
 * Structural JSON equality ignoring key order: JSONB round-trips may
 * reorder object keys, and the guard must not refuse a no-op write
 * because the draft reordered them.
 */
function jsonEquals(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) {
    return false;
  }
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  // localeCompare keeps the sort stable across locales (S2871) — the
  // comparison itself never surfaces to users.
  const aKeys = Object.keys(a).sort((x, y) => x.localeCompare(y));
  const bKeys = Object.keys(b).sort((x, y) => x.localeCompare(y));
  if (aKeys.length !== bKeys.length || aKeys.some((key, i) => key !== bKeys[i])) {
    return false;
  }
  return aKeys.every((key) =>
    jsonEquals(
      (a as Record<string, unknown>)[key],
      (b as Record<string, unknown>)[key],
    ),
  );
}

/** The stable read-only refusal (srd-catalog-import spec): the client
 * translates the code, the backend never formats a human message. */
function throwSourceReadonly(): never {
  throw new BadRequestException({
    code: "source_readonly",
    message: "source_readonly",
  });
}
