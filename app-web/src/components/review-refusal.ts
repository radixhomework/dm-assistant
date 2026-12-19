import type { TFunction } from "i18next";
import { ApiError } from "../api/client.js";

/** The field keys a `fields_invalid` refusal names, as stored — never
 * translated: they tell the DM which keys to look at in the harness's
 * proposal. An unrecognized-keys issue names its keys apart from its
 * (root) path. */
export function refusedFieldKeys(data: unknown): string[] {
  const issues = (data as { issues?: unknown } | undefined)?.issues;
  if (!Array.isArray(issues)) return [];
  const keys = new Set<string>();
  for (const issue of issues as Array<{ path?: unknown; keys?: unknown }>) {
    if (typeof issue.path === "string" && issue.path.length > 0) keys.add(issue.path);
    if (Array.isArray(issue.keys)) {
      for (const key of issue.keys) if (typeof key === "string") keys.add(key);
    }
  }
  return [...keys];
}

/**
 * A refusal as the DM reads it: a stable code through the catalog, the
 * field keys of an invalid-content refusal appended as stored; anything
 * else is shown as it came.
 */
export function refusalMessage(error: unknown, t: TFunction): string {
  if (!(error instanceof ApiError) || !error.code) return String(error);
  const text = t(`errors.${error.code}`, { defaultValue: String(error) });
  if (error.code !== "fields_invalid") return text;
  const keys = refusedFieldKeys(error.data);
  return keys.length > 0
    ? `${text} ${t("review.invalidFields", { keys: keys.join(", ") })}`
    : text;
}
