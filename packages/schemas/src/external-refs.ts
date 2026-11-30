import { z } from "zod";

/**
 * External references (external-references capability): a local
 * catalogue of deep links to external reference sites, grouped by
 * source and kind. The catalogue stores links only — no content is
 * copied from the external sites (GOVERNANCE §4). The entry kinds are
 * free values normalized like the record tags (trim, lowercase,
 * whitespace collapse — `normalizeTags` parity); entry names are stored
 * verbatim and matched accent/case-insensitively against record titles
 * at render time (app-side badge matching service).
 */

/**
 * Normalizes a reference kind exactly like the entities service
 * normalizes tags (trim, lowercase, collapse internal whitespace):
 * single value, empties surface through the schema's emptiness check.
 */
export function normalizeKind(kind: string): string {
  return kind.trim().replaceAll(/\s+/g, " ").toLowerCase();
}

/** True when the value parses as an absolute http(s) URL — deep links
 * to external sites; other schemes (javascript:, data:) are refused. */
export function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

const urlTemplateSchema = z
  .string()
  .max(500)
  .refine(
    (template) => template.includes("{name}"),
    "the URL template must carry the {name} placeholder",
  )
  .refine(
    (template) => isHttpUrl(template.replaceAll("{name}", "test")),
    "the URL template must be an absolute http(s) URL",
  );

export const createExternalSourceSchema = z.object({
  name: z.string().trim().min(1).max(120),
  urlTemplate: urlTemplateSchema.optional(),
});
export type CreateExternalSourceInput = z.infer<typeof createExternalSourceSchema>;

export const updateExternalSourceSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  urlTemplate: urlTemplateSchema.nullable().optional(),
  enabled: z.boolean().optional(),
});
export type UpdateExternalSourceInput = z.infer<typeof updateExternalSourceSchema>;

export const externalSourceIdSchema = z.uuid();

/** The kind is a free value normalized like tags: empty after
 * normalization is rejected (a kindless entry cannot be grouped). */
const refKindSchema = z
  .string()
  .max(80)
  .transform(normalizeKind)
  .refine((kind) => kind.length > 0, "the kind must not be empty");

const refNameSchema = z.string().trim().min(1).max(200);

const refUrlSchema = z
  .string()
  .max(1000)
  .refine(isHttpUrl, "the URL must be an absolute http(s) URL");

export const createExternalRefSchema = z.object({
  sourceId: z.uuid(),
  kind: refKindSchema,
  name: refNameSchema,
  url: refUrlSchema,
});
export type CreateExternalRefInput = z.infer<typeof createExternalRefSchema>;

export const updateExternalRefSchema = z.object({
  kind: refKindSchema.optional(),
  name: refNameSchema.optional(),
  url: refUrlSchema.optional(),
});
export type UpdateExternalRefInput = z.infer<typeof updateExternalRefSchema>;

export const externalRefIdSchema = z.uuid();

/** The source-scoped purge (DM feedback 2026-11-29): the sanctioned
 * bulk-removal channel for external-reference entries, mirroring the
 * catalog purge. The preview lists one source's entries; the confirm
 * deletes the accepted ids in one transaction. Sources themselves stay
 * non-deletable — disabling remains the retirement path. */
export const refPurgeQuerySchema = z.object({
  sourceId: externalSourceIdSchema,
});
export const refPurgeConfirmSchema = refPurgeQuerySchema.extend({
  ids: z.array(z.uuid()).min(1),
});
export type RefPurgeQueryInput = z.infer<typeof refPurgeQuerySchema>;
export type RefPurgeConfirmInput = z.infer<typeof refPurgeConfirmSchema>;

/** One bulk-import element ({kind, name, url}) targeted at one chosen
 * source — the documented format of `docs/external-references.md`. The
 * admin import validates per element: a failing element is skipped and
 * reported, it never blocks the run. */
export const refImportEntrySchema = z.object({
  kind: refKindSchema,
  name: refNameSchema,
  url: refUrlSchema,
});
export type RefImportEntry = z.infer<typeof refImportEntrySchema>;

/** The import file is a bare JSON array of entries. */
export const refImportFileSchema = z.array(refImportEntrySchema);

/**
 * Resolves a source's URL template with the entry name substituted
 * verbatim — the prefill is a convenience the DM adjusts to the site's
 * exact slug (decision 15: `{name}` resolves at add time, never at
 * render).
 */
export function resolveUrlTemplate(template: string, name: string): string {
  // A replacement callback: a string replacement would interpret `$$`,
  // `$&` and friends in the name as directives (round-4 review).
  return template.replaceAll("{name}", () => name);
}
