import { sql, type SQL } from "drizzle-orm";
import { proseFieldKeys } from "@dm/schemas";

/**
 * Search-index extraction (full-text-search capability): the indexed
 * text of a record is its title plus the string values of its
 * template-declared text fields — the prose and short-text keys the
 * registry marks in `proseFieldKeys` (the same set the mention scanner
 * uses), and the `era` of its calendar dates (free short text, the
 * registry's calendar date vocabulary: "Age of Wolves"). Non-text
 * values (numbers, money, enums, references, asset refs, play statuses)
 * are never indexed, and neither is the structured Statistics block.
 *
 * The free numeric strings (population, member counts, weight, level)
 * stay out on purpose, and so does the inventory of gap markers that
 * rides this selection: a number left to fill is an empty field, not a
 * marker (round 5, DM decision 2026-12-05).
 *
 * The vector is computed IN SQL from those values (see
 * `buildSearchVector`) with the ONE fixed `simple_unaccent`
 * configuration (PRE-SPEC §2 decision of 2026-11-09): title weighted A,
 * field text weighted B, so title matches rank above field matches.
 */

/** The `era` member of a calendar date value, when it holds text:
 * a calendar date is the one field type that nests a short text. */
function eraOf(value: unknown): string | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  const era = (value as Record<string, unknown>).era;
  return typeof era === "string" && era.length > 0 ? era : null;
}

/** The prose + short-text [key, value] pairs of a record's fields, in
 * field-key order. Pure generator — the single selection rule every
 * text consumer shares (search index, gap-marker scan): registry-declared
 * keys only, string values, non-empty. A calendar date contributes its
 * `era` under `<field>.era`. */
export function* textFields(fields: unknown): Generator<[string, string]> {
  const record = (fields ?? {}) as Record<string, unknown>;
  for (const [key, value] of Object.entries(record)) {
    if (proseFieldKeys.has(key) && typeof value === "string" && value.length > 0) {
      yield [key, value];
    }
    const era = eraOf(value);
    if (era !== null) {
      yield [`${key}.era`, era];
    }
  }
}

/** The prose + short-text field values of a record, joined by newlines
 * (field-key order — irrelevant for matching, the B weight is uniform).
 * Pure function — shared by the write path (entities service), the
 * headline rendering (search service) and the migration drift guard. */
export function extractSearchableText(fields: unknown): string {
  return [...textFields(fields)]
    .map(([, value]) => value)
    .join("\n");
}

/**
 * The tsvector fragment for a record write: title weighted A, the
 * record's text field values weighted B, both lexized through the fixed
 * `simple_unaccent` configuration. Pass the extracted text from
 * `extractSearchableText` (empty string is fine — the weighted concat
 * degrades to the title alone).
 */
export function buildSearchVector(title: string, fieldsText: string): SQL {
  return sql`setweight(to_tsvector('simple_unaccent', ${title}), 'A') || setweight(to_tsvector('simple_unaccent', ${fieldsText}), 'B')`;
}
