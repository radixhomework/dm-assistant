import { Inject, Injectable, Logger, Optional } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { asc, eq, inArray, or, sql } from "drizzle-orm";
import { assets, entities, mentions, relationships } from "../database/schema.js";
import type { Db } from "../database/database.module.js";
import { DB } from "../database/database.module.js";
import { templateSchemaOf } from "@dm/schemas";
import type { Env } from "@dm/schemas";
import { ENV } from "../config/env.js";
import { StorageService } from "../assets/storage.service.js";
import { TRASH_PREFIX } from "../assets/trash.js";
import { detectGapMarkers, type GapMarker } from "./gap-markers.js";

/** One pending marker as the API carries it: the field key (rendered
 * through the `fields.*` i18n labels client-side) and the note after
 * the colon, empty for a bare marker. */
export type GapEntry = GapMarker;

/** The markers of one record, the group the inventory is shaped around. */
export type GapRecordGroup = {
  id: string;
  slug: string;
  title: string;
  type: string;
  markers: GapEntry[];
};

export type GapInventory = {
  /** Records carrying at least one marker, ordered by title. */
  records: GapRecordGroup[];
  /** Distinct records affected — group count, not marker count. */
  recordCount: number;
  /** Total pending markers across the scope. */
  markerCount: number;
};

/** A stored mention whose target slug matches no record. */
export type DeadLink = {
  id: string;
  slug: string;
  title: string;
  type: string;
  targetSlug: string;
};

export type DeadLinkReport = {
  /** Mentions to missing records, ordered by mentioning title. */
  links: DeadLink[];
  count: number;
};

/** A record nothing points at — a candidate for the DM to judge. */
export type OrphanRecord = {
  id: string;
  slug: string;
  title: string;
  type: string;
};

export type OrphanReport = {
  records: OrphanRecord[];
  count: number;
};

/** Stable machine reason codes, translated client-side (PRE-SPEC §1). */
export type ViolationReason =
  | "unrecognized_key"
  | "out_of_enum"
  | "invalid_shape"
  | "unknown_template";

export type TemplateViolation = {
  id: string;
  slug: string;
  title: string;
  type: string;
  /** Offending field key; empty for the unknown-template violation. */
  fieldKey: string;
  reason: ViolationReason;
};

export type ViolationReport = {
  violations: TemplateViolation[];
  count: number;
};

export type AssetAnomaly =
  | { kind: "object_without_row"; key: string }
  | {
      kind: "row_without_object";
      id: string;
      fileName: string;
      /** Which stored key of the row is missing from the bucket. */
      side: "original" | "thumbnail";
      key: string;
    };

export type AssetAnomalyReport = {
  anomalies: AssetAnomaly[];
  count: number;
};

/** A slot of the audit report: the check's result, or an error marker
 * when computing it failed — one failing check never hides the others. */
export type AuditSlot<T> =
  | ({ ok: true } & T)
  | { ok: false; error: string };

export type AuditReport = {
  deadLinks: AuditSlot<DeadLinkReport>;
  orphans: AuditSlot<OrphanReport>;
  templateViolations: AuditSlot<ViolationReport>;
  assetAnomalies: AuditSlot<AssetAnomalyReport>;
  /** The pending marker count — the listing lives on the gap page. */
  gaps: AuditSlot<{ pendingCount: number }>;
};

/**
 * The daily schedule (design decision 7): one world needs no
 * configurable cadence — the DM reads the page on demand, the job
 * exists so the outcome is observably run (and logged) without a
 * trigger. Adjust here, not through a setting, until asked.
 */
export const AUDIT_CRON = "0 5 * * *";

/** A reason finding before it is bound to its record. */
type ReasonFinding = { fieldKey: string; reason: Exclude<ViolationReason, "unknown_template"> };

/** What the audit reads from a schema issue. Structural on purpose: Zod
 * is a dependency of the schemas package, not of the app, so the audit
 * names what it uses instead of importing Zod's issue type. */
type IssueShape = {
  code: string;
  path: readonly PropertyKey[];
  keys?: readonly string[];
};

/** What the asset check reads of an asset row. */
const assetRowColumns = {
  id: assets.id,
  s3Key: assets.s3Key,
  thumbnailKey: assets.thumbnailKey,
  fileName: assets.fileName,
};
type AssetRow = { id: string; s3Key: string; thumbnailKey: string; fileName: string };

/** An object a row claims that the listing did not hold. */
type MissingObject = {
  row: AssetRow;
  side: "original" | "thumbnail";
  key: string;
};

/** Map one schema issue to stable reason findings (PRE-SPEC §1 codes). */
function mapIssue(issue: IssueShape): ReasonFinding[] {
  if (issue.code === "unrecognized_keys") {
    // One finding per offending key, so the DM sees each stray field.
    return (issue.keys ?? []).map((key) => ({
      fieldKey: key,
      reason: "unrecognized_key" as const,
    }));
  }
  if (issue.code === "invalid_value") {
    // The enum vocabulary's failure: the value sits outside the
    // template's predefined list (PRE-SPEC §5).
    return [{ fieldKey: issue.path.join("."), reason: "out_of_enum" }];
  }
  return [{ fieldKey: issue.path.join("."), reason: "invalid_shape" }];
}

/**
 * Coherence audit (coherence-audit capability): the four read-only
 * checks, computed at query time like the gap inventory — always
 * fresh, correct at single-world scale. Report-only: resolution is
 * the DM's edit (charter rule 7) — nothing here writes.
 */
@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    // Optional so the plain-instantiation unit tests (no Nest
    // container) keep working: only the asset cross-check needs them.
    @Optional() private readonly storage?: StorageService,
    @Optional() @Inject(ENV) private readonly env?: Env,
  ) {}

  async inventory(filters: { type?: string }): Promise<GapInventory> {
    const rows = await this.db
      .select({
        id: entities.id,
        slug: entities.slug,
        title: entities.title,
        type: entities.type,
        fields: entities.fields,
      })
      .from(entities)
      .where(filters.type ? eq(entities.type, filters.type) : undefined)
      .orderBy(asc(entities.title));

    const records: GapRecordGroup[] = [];
    let markerCount = 0;
    for (const row of rows) {
      const markers = detectGapMarkers(row.fields);
      if (markers.length === 0) continue;
      records.push({
        id: row.id,
        slug: row.slug,
        title: row.title,
        type: row.type,
        markers,
      });
      markerCount += markers.length;
    }
    return { records, recordCount: records.length, markerCount };
  }

  /**
   * Dead links: the mentions table is the parse-time projection kept
   * per save (entities.service), so the check is an anti-join against
   * the entity slugs — never a re-parse of the bodies. Slug
   * uniqueness (entities.slug UNIQUE) makes the join exact.
   */
  async deadLinks(): Promise<DeadLinkReport> {
    const links = await this.db
      .select({
        id: entities.id,
        slug: entities.slug,
        title: entities.title,
        type: entities.type,
        targetSlug: mentions.targetSlug,
      })
      .from(mentions)
      .innerJoin(entities, eq(mentions.entityId, entities.id))
      .where(
        sql`NOT EXISTS (SELECT 1 FROM ${entities} e WHERE e.slug = ${mentions.targetSlug})`,
      )
      .orderBy(asc(entities.title), asc(mentions.targetSlug));
    return { links, count: links.length };
  }

  /**
   * Orphans: no incoming mention from another record (self-mentions
   * excluded), no incoming relationship of any kind, and no outgoing
   * hierarchy link — a placed scene points at its parent (child→parent
   * rows), and that placement is exactly what makes it non-orphan.
   * Only `campaign` and `chapter` are hierarchy links: an outgoing
   * reference such as a nation's capital says what that record points
   * at, not that anything placed it.
   */
  async orphans(): Promise<OrphanReport> {
    const records = await this.db
      .select({
        id: entities.id,
        slug: entities.slug,
        title: entities.title,
        type: entities.type,
      })
      .from(entities)
      .where(
        sql`NOT EXISTS (SELECT 1 FROM ${relationships} r WHERE r.to_id = ${entities.id})
            AND NOT EXISTS (
              SELECT 1 FROM ${relationships} h
              WHERE h.from_id = ${entities.id}
                AND h.kind IN ('campaign', 'chapter')
            )
            AND NOT EXISTS (
              SELECT 1 FROM ${mentions} m
              WHERE m.target_slug = ${entities.slug} AND m.entity_id <> ${entities.id}
            )`,
      )
      .orderBy(asc(entities.title));
    return { records, count: records.length };
  }

  /**
   * Template violations: the stored `fields` against the registry's
   * Zod schema. All template fields are optional (PRE-SPEC §5 rule 6)
   * — a missing field is never a violation; stray keys, out-of-enum
   * values and wrong shapes are. An unregistered type is one
   * violation of its own, labeled with what is stored. The stored value
   * is validated as read: a JSON `null` (accepted by the column, which
   * only refuses SQL NULL) is not an object, so it is a root-level
   * wrong shape reported with an empty field key.
   */
  async templateViolations(): Promise<ViolationReport> {
    const rows = await this.db
      .select({
        id: entities.id,
        slug: entities.slug,
        title: entities.title,
        type: entities.type,
        fields: entities.fields,
      })
      .from(entities)
      .orderBy(asc(entities.title));

    const violations: TemplateViolation[] = [];
    for (const row of rows) {
      const schema = templateSchemaOf(row.type);
      if (schema === undefined) {
        violations.push({
          id: row.id,
          slug: row.slug,
          title: row.title,
          type: row.type,
          fieldKey: "",
          reason: "unknown_template",
        });
        continue;
      }
      const parsed = schema.fields.safeParse(row.fields);
      if (parsed.success) continue;
      for (const issue of parsed.error.issues) {
        for (const finding of mapIssue(issue)) {
          violations.push({
            ...finding,
            id: row.id,
            slug: row.slug,
            title: row.title,
            type: row.type,
          });
        }
      }
    }
    return { violations, count: violations.length };
  }

  /**
   * Asset anomalies, both directions: stored objects without an
   * `assets` row, and rows whose original or thumbnail key matches no
   * stored object. Read-only — the DM acts through the asset manager.
   *
   * Assets change while the check runs, and no read order covers both
   * directions (an upload stores its objects before its row commits, a
   * deletion drops the row before its objects): the rows are read after
   * the listing to narrow the window. Confirm each candidate with an
   * object lookup and a fresh row read to discard changes that have
   * settled during the scan.
   */
  async assetAnomalies(): Promise<AssetAnomalyReport> {
    if (this.storage === undefined || this.env === undefined) {
      throw new Error("asset anomaly check unavailable: storage not configured");
    }
    const bucket = this.env.S3_BUCKET;
    const storage = this.storage;
    // The trash area is neither an orphan nor a missing object: a deleted
    // asset waits there until a backup covers its loss.
    const stored = new Set(
      (await storage.listKeys(bucket)).filter((key) => !key.startsWith(TRASH_PREFIX)),
    );
    const rows = await this.db.select(assetRowColumns).from(assets).orderBy(asc(assets.fileName));

    // Candidates: objects a row claims but the listing lacks, and
    // objects the listing holds but no row claims.
    const claimed = new Set(rows.flatMap((row) => [row.s3Key, row.thumbnailKey]));
    const missing: MissingObject[] = rows.flatMap((row) =>
      [
        { side: "original" as const, key: row.s3Key },
        { side: "thumbnail" as const, key: row.thumbnailKey },
      ]
        .filter((candidate) => !stored.has(candidate.key))
        .map((candidate) => ({ ...candidate, row })),
    );
    const unclaimed = [...stored].filter((key) => !claimed.has(key));
    const keys = [...new Set([...missing.map((item) => item.key), ...unclaimed])];
    if (keys.length === 0) return { anomalies: [], count: 0 };

    const present = await this.storedAmong(bucket, keys);
    // Read the rows after the object lookups so a row committed by an
    // upload or removed by a deletion during those lookups is visible.
    const current = await this.db
      .select(assetRowColumns)
      .from(assets)
      .where(or(inArray(assets.s3Key, keys), inArray(assets.thumbnailKey, keys)));
    const currentById = new Map(current.map((row) => [row.id, row]));
    const currentKeys = new Set(current.flatMap((row) => [row.s3Key, row.thumbnailKey]));

    const anomalies = [
      ...this.upheldMissingObjects(missing, present, currentById),
      ...unclaimed
        .filter((key) => present.has(key) && !currentKeys.has(key))
        .map((key): AssetAnomaly => ({ kind: "object_without_row", key })),
    ];
    return { anomalies, count: anomalies.length };
  }

  /** The candidate keys the store holds at confirmation. A store that
   * cannot answer throws: an outage is never read as an absence. */
  private async storedAmong(bucket: string, keys: string[]): Promise<Set<string>> {
    const storage = this.storage;
    if (storage === undefined) {
      throw new Error("asset anomaly check unavailable: storage not configured");
    }
    const held = await Promise.all(
      keys.map(async (key) => ((await storage.exists(bucket, key)) ? key : undefined)),
    );
    return new Set(held.filter((key) => key !== undefined));
  }

  /**
   * The missing objects that stand after confirmation: the object is
   * still absent, its row still exists, and that row still claims the
   * key on the side first read — an asset deleted or replaced during
   * the check is not reported.
   */
  private upheldMissingObjects(
    missing: MissingObject[],
    present: Set<string>,
    currentById: Map<string, AssetRow>,
  ): AssetAnomaly[] {
    const anomalies: AssetAnomaly[] = [];
    for (const item of missing) {
      const row = currentById.get(item.row.id);
      if (row === undefined || present.has(item.key)) continue;
      const claimedKey = item.side === "original" ? row.s3Key : row.thumbnailKey;
      if (claimedKey !== item.key) continue;
      anomalies.push({
        kind: "row_without_object",
        id: row.id,
        fileName: row.fileName,
        side: item.side,
        key: item.key,
      });
    }
    return anomalies;
  }

  /**
   * The full report: every check in its own slot, isolated so one
   * failure never suppresses the others (an errored check is data in
   * a 200 response, not a failed request).
   */
  async runAudit(): Promise<AuditReport> {
    const slot = async <T>(
      label: string,
      check: () => Promise<T>,
    ): Promise<AuditSlot<T>> => {
      try {
        return { ok: true, ...(await check()) };
      } catch (error) {
        this.logger.error(`Audit check "${label}" failed: ${String(error)}`);
        return { ok: false, error: label };
      }
    };
    const gaps = await slot("gaps", async () => {
      const inventory = await this.inventory({});
      return { pendingCount: inventory.markerCount };
    });
    return {
      gaps,
      deadLinks: await slot("dead_links", () => this.deadLinks()),
      orphans: await slot("orphans", () => this.orphans()),
      templateViolations: await slot("template_violations", () =>
        this.templateViolations(),
      ),
      assetAnomalies: await slot("asset_anomalies", () => this.assetAnomalies()),
    };
  }

  /**
   * The scheduled entry point (@Cron AUDIT_CRON): the same runAudit —
   * the outcome (checks run, counts, failures) is observable in the
   * logs; the DM reads the page for the findings themselves.
   */
  @Cron(AUDIT_CRON)
  async scheduledRun(): Promise<void> {
    const report = await this.runAudit();
    const count = (slot: AuditSlot<{ count?: number }>) =>
      slot.ok ? (slot.count ?? 0) : "failed";
    this.logger.log(
      `Scheduled audit: dead_links=${count(report.deadLinks)}, ` +
        `orphans=${count(report.orphans)}, ` +
        `template_violations=${count(report.templateViolations)}, ` +
        `asset_anomalies=${count(report.assetAnomalies)}, ` +
        `gaps=${report.gaps.ok ? report.gaps.pendingCount : "failed"}`,
    );
  }
}
