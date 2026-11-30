import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type {
  CreateExternalRefInput,
  CreateExternalSourceInput,
  RefImportEntry,
  UpdateExternalRefInput,
  UpdateExternalSourceInput,
} from "@dm/schemas";
import { normalizeKind, refImportEntrySchema } from "@dm/schemas";
import type { Db } from "../database/database.module.js";
import { DB } from "../database/database.module.js";
import { isUniqueViolation } from "../database/unique-violation.js";
import { externalRefs, externalSources } from "../database/schema.js";
import { EntitiesService } from "../entities/entities.service.js";

export type ExternalSourceRow = typeof externalSources.$inferSelect;

/** The client-facing source shape: the enabled flag is a boolean. */
export type ExternalSourceView = {
  id: string;
  name: string;
  urlTemplate: string | null;
  enabled: boolean;
};

/** The import's match key: (kind, name) under one source. JSON keeps
 * the pair unambiguous whatever characters a name carries. */
function entryKey(kind: string, name: string): string {
  return JSON.stringify([kind, name]);
}

/** One catalogue entry with its source embedded — the Reference
 * channel and the badges read the source name straight off it. */
export type ExternalRefView = {
  id: string;
  sourceId: string;
  sourceName: string;
  kind: string;
  name: string;
  url: string;
};

/** The bulk-import report: each creation, update and skip is stated
 * (the run never deletes — an entry absent from the file stays). */
export type RefImportReport = {
  created: Array<{ kind: string; name: string; url: string }>;
  updated: Array<{ kind: string; name: string; url: string }>;
  skipped: Array<{ name: string; reason: string }>;
};

@Injectable()
export class ExternalRefsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly entities: EntitiesService,
  ) {}

  toSourceView(row: ExternalSourceRow): ExternalSourceView {
    return {
      id: row.id,
      name: row.name,
      urlTemplate: row.urlTemplate,
      enabled: row.enabled,
    };
  }

  /** The registry, alphabetical — the admin management surface lists
   * disabled sources too (they must be re-enableable). */
  async listSources(): Promise<ExternalSourceView[]> {
    const rows = await this.db
      .select()
      .from(externalSources)
      .orderBy(asc(externalSources.name));
    return rows.map((row) => this.toSourceView(row));
  }

  async createSource(input: CreateExternalSourceInput): Promise<ExternalSourceView> {
    try {
      const [row] = await this.db
        .insert(externalSources)
        .values({
          name: input.name,
          urlTemplate: input.urlTemplate ?? null,
        })
        .returning();
      return this.toSourceView(row);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException({
          code: "external_source_name_taken",
          message: "external_source_name_taken",
        });
      }
      throw error;
    }
  }

  async updateSource(
    id: string,
    input: UpdateExternalSourceInput,
  ): Promise<ExternalSourceView> {
    const patch = {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.urlTemplate !== undefined
        ? { urlTemplate: input.urlTemplate }
        : {}),
      ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
    };
    // A schema-valid empty patch carries nothing to write: the row is
    // returned unchanged rather than handed to the query builder, which
    // refuses an empty UPDATE.
    if (Object.keys(patch).length === 0) {
      return this.sourceViewById(id);
    }
    try {
      const [row] = await this.db
        .update(externalSources)
        .set(patch)
        .where(eq(externalSources.id, id))
        .returning();
      if (!row) {
        throw new NotFoundException(`External source '${id}' not found`);
      }
      return this.toSourceView(row);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException({
          code: "external_source_name_taken",
          message: "external_source_name_taken",
        });
      }
      throw error;
    }
  }

  async createEntry(input: CreateExternalRefInput): Promise<ExternalRefView> {
    await this.requireSource(input.sourceId);
    const [row] = await this.db
      .insert(externalRefs)
      .values({
        sourceId: input.sourceId,
        // The kind normalizes here — the single enforcement point any
        // adapter (REST, the P5 MCP) inherits; the schemas package
        // applies the same normalization at the validation layer.
        kind: normalizeKind(input.kind),
        name: input.name,
        url: input.url,
      })
      .returning();
    const view = await this.refViewById(row.id);
    if (!view) throw new NotFoundException(`External ref '${row.id}' not found`);
    return view;
  }

  async updateEntry(id: string, input: UpdateExternalRefInput): Promise<ExternalRefView> {
    const patch = {
      ...(input.kind !== undefined ? { kind: normalizeKind(input.kind) } : {}),
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.url !== undefined ? { url: input.url } : {}),
    };
    // Same as the sources: an empty patch is a read, not a failed write.
    if (Object.keys(patch).length === 0) {
      const view = await this.refViewById(id);
      if (!view) throw new NotFoundException(`External ref '${id}' not found`);
      return view;
    }
    const [row] = await this.db
      .update(externalRefs)
      .set(patch)
      .where(eq(externalRefs.id, id))
      .returning();
    if (!row) {
      throw new NotFoundException(`External ref '${id}' not found`);
    }
    const view = await this.refViewById(row.id);
    if (!view) throw new NotFoundException(`External ref '${row.id}' not found`);
    return view;
  }

  async deleteEntry(id: string): Promise<void> {
    const [row] = await this.db
      .delete(externalRefs)
      .where(eq(externalRefs.id, id))
      .returning();
    if (!row) {
      throw new NotFoundException(`External ref '${id}' not found`);
    }
  }

  /**
   * The DM-wide catalogue read feeding the Reference channel and the
   * admin entries view: enabled sources only, filters by source, kind
   * and a name fragment (accent-insensitive through unaccent, like the
   * search promise), grouped by source then kind then name.
   */
  async listEntries(filters: {
    sourceId?: string;
    kind?: string;
    name?: string;
  }): Promise<ExternalRefView[]> {
    const conditions = [eq(externalSources.enabled, true)];
    if (filters.sourceId) {
      conditions.push(eq(externalRefs.sourceId, filters.sourceId));
    }
    if (filters.kind) {
      conditions.push(eq(externalRefs.kind, normalizeKind(filters.kind)));
    }
    if (filters.name) {
      // Escape ILIKE wildcards so the fragment matches literally — `_`
      // and `%` are pattern operators, not name characters.
      const literal = filters.name.replaceAll(/[%_\\]/g, String.raw`\$&`);
      const pattern = `%${literal}%`;
      conditions.push(
        sql`unaccent(${externalRefs.name}) ILIKE unaccent(${pattern})`,
      );
    }
    const rows = await this.db
      .select({
        id: externalRefs.id,
        sourceId: externalRefs.sourceId,
        sourceName: externalSources.name,
        kind: externalRefs.kind,
        name: externalRefs.name,
        url: externalRefs.url,
      })
      .from(externalRefs)
      .innerJoin(externalSources, eq(externalSources.id, externalRefs.sourceId))
      .where(and(...conditions))
      .orderBy(
        asc(externalSources.name),
        asc(externalRefs.kind),
        asc(externalRefs.name),
      );
    return rows;
  }

  /**
   * The badge matching (render-time, decision 15): the entries whose
   * normalized name equals the record's normalized title — exact match,
   * case- and accent-insensitive — under enabled sources only. No
   * association work for the DM: "no match, no badges" keeps sheets
   * clean.
   */
  async refsForTitle(title: string): Promise<ExternalRefView[]> {
    const rows = await this.db
      .select({
        id: externalRefs.id,
        sourceId: externalRefs.sourceId,
        sourceName: externalSources.name,
        kind: externalRefs.kind,
        name: externalRefs.name,
        url: externalRefs.url,
      })
      .from(externalRefs)
      .innerJoin(externalSources, eq(externalSources.id, externalRefs.sourceId))
      .where(
        and(
          eq(externalSources.enabled, true),
          sql`lower(unaccent(${externalRefs.name})) = lower(unaccent(${title}))`,
        ),
      )
      .orderBy(
        asc(externalSources.name),
        asc(externalRefs.kind),
        asc(externalRefs.name),
      );
    return rows;
  }

  /** The badges of one record: resolved from its current title through
   * the sheet read (the route carries the slug, not the title). */
  async refsForRecord(slug: string): Promise<ExternalRefView[]> {
    const record = await this.entities.getBySlug(slug);
    return this.refsForTitle(record.title);
  }

  /**
   * The bulk import: one JSON array of {kind, name, url} targeted at
   * one chosen source. Elements validate one by one — an invalid one is
   * skipped and reported, never blocking the run; a valid one updates
   * the (source, kind, name) entry when it exists, is created
   * otherwise, and nothing is deleted. All valid writes execute in one
   * transaction (all-or-nothing, like the catalog import's accepted
   * set) as three set-based statements — one read of the source's
   * keys, then one UPDATE and one INSERT over a JSON recordset — so a
   * large file costs a constant number of round trips.
   */
  async importEntries(sourceId: string, file: Buffer): Promise<RefImportReport> {
    await this.requireSource(sourceId);
    const elements = this.parseImportFile(file);
    const report: RefImportReport = { created: [], updated: [], skipped: [] };
    const parsed: RefImportEntry[] = [];
    for (const element of elements) {
      const result = refImportEntrySchema.safeParse(element);
      if (!result.success) {
        report.skipped.push({
          name: this.describeElement(element),
          reason: "invalid_entry",
        });
        continue;
      }
      parsed.push(result.data);
    }
    return this.db.transaction(async (tx) => {
      const rows = await tx
        .select({
          id: externalRefs.id,
          kind: externalRefs.kind,
          name: externalRefs.name,
        })
        .from(externalRefs)
        .where(eq(externalRefs.sourceId, sourceId));
      // One in-memory pass sorts every element into an update of a
      // stored row or an insert. A file may carry the same key twice:
      // the first occurrence creates or updates, a later one updates
      // again, and the last URL wins — what a sequential write did.
      const stored = new Map(rows.map((row) => [entryKey(row.kind, row.name), row]));
      const fresh = new Map<string, RefImportEntry>();
      const urls = new Map<string, string>();
      for (const entry of parsed) {
        const key = entryKey(entry.kind, entry.name);
        const row = stored.get(key);
        if (row) {
          urls.set(row.id, entry.url);
          report.updated.push(entry);
          continue;
        }
        if (fresh.has(key)) {
          report.updated.push(entry);
        } else {
          report.created.push(entry);
        }
        fresh.set(key, entry);
      }
      // The rows travel as one JSON parameter: jsonb_to_recordset reads
      // them back as typed columns, and JSON.stringify has already
      // escaped every quote and backslash a name may carry.
      if (urls.size > 0) {
        const rows = JSON.stringify(
          [...urls].map(([id, url]) => ({ id, url })),
        );
        await tx.execute(sql`
          UPDATE external_refs SET url = incoming.url
          FROM jsonb_to_recordset(${rows}::jsonb) AS incoming(id uuid, url text)
          WHERE external_refs.id = incoming.id`);
      }
      if (fresh.size > 0) {
        const rows = JSON.stringify([...fresh.values()]);
        await tx.execute(sql`
          INSERT INTO external_refs (source_id, kind, name, url)
          SELECT ${sourceId}::uuid, incoming.kind, incoming.name, incoming.url
          FROM jsonb_to_recordset(${rows}::jsonb)
            AS incoming(kind text, name text, url text)`);
      }
      return report;
    });
  }

  /**
   * The source-scoped purge (DM feedback 2026-11-29, mirrors the
   * catalog purge): the preview lists one source's entries; the
   * confirm deletes the accepted ids in one statement — atomic by
   * itself — and only among that source's rows, never touching another
   * source's entries. The report is built from the rows the statement
   * actually deleted: under READ COMMITTED, another administrator may
   * have removed a selected row between the preview and the confirm,
   * and the report must not claim a deletion it did not perform.
   * Entries have no hierarchy, so nothing is blocked.
   */
  async purgePreview(sourceId: string): Promise<ExternalRefView[]> {
    await this.requireSource(sourceId);
    const rows = await this.db
      .select({
        id: externalRefs.id,
        sourceId: externalRefs.sourceId,
        sourceName: externalSources.name,
        kind: externalRefs.kind,
        name: externalRefs.name,
        url: externalRefs.url,
      })
      .from(externalRefs)
      .innerJoin(externalSources, eq(externalSources.id, externalRefs.sourceId))
      .where(eq(externalRefs.sourceId, sourceId))
      .orderBy(asc(externalRefs.kind), asc(externalRefs.name));
    return rows;
  }

  async purgeConfirm(
    sourceId: string,
    ids: string[],
  ): Promise<{ deleted: number; removed: Array<{ kind: string; name: string }> }> {
    await this.requireSource(sourceId);
    if (ids.length === 0) {
      return { deleted: 0, removed: [] };
    }
    const removed = await this.db
      .delete(externalRefs)
      .where(
        and(inArray(externalRefs.id, ids), eq(externalRefs.sourceId, sourceId)),
      )
      .returning({ kind: externalRefs.kind, name: externalRefs.name });
    // A deterministic report whatever the storage order returns.
    removed.sort(
      (a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name),
    );
    return { deleted: removed.length, removed };
  }

  /** The import file must be a bare JSON array (docs/external-references.md). */
  private parseImportFile(file: Buffer): unknown[] {
    let parsed: unknown;
    try {
      parsed = JSON.parse(file.toString("utf8"));
    } catch {
      throw new BadRequestException({
        code: "import_invalid_payload",
        message: "import_invalid_payload",
      });
    }
    if (!Array.isArray(parsed)) {
      throw new BadRequestException({
        code: "import_invalid_payload",
        message: "import_invalid_payload",
      });
    }
    return parsed;
  }

  /** The skipped report names the element by the best name field it
   * carries — never by index alone. */
  private describeElement(element: unknown): string {
    if (typeof element === "object" && element !== null) {
      const name = (element as { name?: unknown }).name;
      if (typeof name === "string" && name.trim() !== "") return name;
    }
    return "?";
  }

  private async requireSource(sourceId: string): Promise<ExternalSourceRow> {
    const [row] = await this.db
      .select()
      .from(externalSources)
      .where(eq(externalSources.id, sourceId))
      .limit(1);
    if (!row) {
      throw new NotFoundException(`External source '${sourceId}' not found`);
    }
    return row;
  }

  private async sourceViewById(id: string): Promise<ExternalSourceView> {
    const [row] = await this.db
      .select()
      .from(externalSources)
      .where(eq(externalSources.id, id))
      .limit(1);
    if (!row) {
      throw new NotFoundException(`External source '${id}' not found`);
    }
    return this.toSourceView(row);
  }

  /** The joined single-row view — the source name rides along. */
  private async refViewById(id: string): Promise<ExternalRefView | undefined> {
    const [row] = await this.db
      .select({
        id: externalRefs.id,
        sourceId: externalRefs.sourceId,
        sourceName: externalSources.name,
        kind: externalRefs.kind,
        name: externalRefs.name,
        url: externalRefs.url,
      })
      .from(externalRefs)
      .innerJoin(externalSources, eq(externalSources.id, externalRefs.sourceId))
      .where(eq(externalRefs.id, id))
      .limit(1);
    return row;
  }
}
