import { api } from "./client.js";

/** A stored mention whose target matches no record. */
export type DeadLink = {
  id: string;
  slug: string;
  title: string;
  type: string;
  targetSlug: string;
};

/** A record nothing points at — a candidate for the DM to judge. */
export type OrphanRecord = {
  id: string;
  slug: string;
  title: string;
  type: string;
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
  fieldKey: string;
  reason: ViolationReason;
};

export type AssetAnomaly =
  | { kind: "object_without_row"; key: string }
  | {
      kind: "row_without_object";
      id: string;
      fileName: string;
      side: "original" | "thumbnail";
      key: string;
    };

/** One check's slot: its result, or an error marker when computing it
 * failed — one failing check never hides the others. */
export type AuditSlot<T> =
  | ({ ok: true } & T)
  | { ok: false; error: string };

export type AuditReport = {
  deadLinks: AuditSlot<{ links: DeadLink[]; count: number }>;
  orphans: AuditSlot<{ records: OrphanRecord[]; count: number }>;
  templateViolations: AuditSlot<{ violations: TemplateViolation[]; count: number }>;
  assetAnomalies: AuditSlot<{ anomalies: AssetAnomaly[]; count: number }>;
  gaps: AuditSlot<{ pendingCount: number }>;
};

/**
 * The full coherence report. Unlike the shared gap inventory, the
 * report is read fresh on every mounting view: the checks are
 * query-time scans, always current — the audit page never shows a
 * stale cache.
 */
export function fetchAudit(): Promise<AuditReport> {
  return api<AuditReport>("/api/audit");
}
