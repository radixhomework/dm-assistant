/**
 * Template schema factory: the shared shape every per-template file uses.
 * 
 * template() wraps a strict fields object (validated against the fields
 * JSONB) plus reference declarations — references live in the
 * relationships table with kind equal to their field key, never in the
 * fields JSONB. catalogSchema() derives the shared catalog body.
 */

import { z } from "zod";
import { assetIdOfDestination, assetReferenceSchema } from "./vocabulary.js";
import { statisticsSchema } from "./statistics.js";

export const referenceCardinalities = ["one", "many"] as const;
export type ReferenceCardinality = (typeof referenceCardinalities)[number];

export type ReferenceDeclaration = {
  /** The template types the field may point at (one or several). */
  targets: string[];
  cardinality: ReferenceCardinality;
};

export type TemplateSchema = {
  /** Field validation: applies to the `fields` JSONB (references excluded). */
  fields: z.ZodType;
  /** Reference fields: rendered from the relationships table, key → target. */
  references: Record<string, ReferenceDeclaration>;
};

export const proseField = z.string().optional();
export const assetField = assetReferenceSchema.optional();

/**
 * Builds a template schema: strict fields object + reference declarations.
 * All template fields are optional (no required field, PRE-SPEC §5 rule 6).
 */
export function template(
  fields: Record<string, z.ZodType>,
  references: Record<string, ReferenceDeclaration> = {},
): TemplateSchema {
  return { fields: z.object(fields).strict(), references };
}

const toTargets = (target: string | string[]): string[] =>
  Array.isArray(target) ? target : [target];

export const refOne = (target: string | string[]): ReferenceDeclaration => ({
  targets: toTargets(target),
  cardinality: "one",
});
export const refMany = (target: string | string[]): ReferenceDeclaration => ({
  targets: toTargets(target),
  cardinality: "many",
});

/** Catalog body: Pitch, [Statistics], Public description, Private description. */
/**
 * Builds the shared catalog body; withStatistics embeds the Statistics
 * block (fauna and flora only).
 */
export function catalogSchema(withStatistics: boolean): TemplateSchema {
  const fields: Record<string, z.ZodType> = {
    pitch: z.string().optional(),
    public_description: proseField,
    private_description: proseField,
  };
  if (withStatistics) {
    fields.statistics = statisticsSchema.optional();
  }
  return template(fields);
}

/** Field keys whose values are prose — edited with the rich-text editor
 * and scanned for @slug mentions alongside the body. */
export const proseFieldKeys = new Set([
  "physical_traits",
  "public_description",
  "private_description",
  "dm_summary",
  "traits",
  "actions",
  "bonus_actions",
  "reactions",
  "legendary_actions",
  "running_notes",
  "pitch",
  "characteristics",
  "commerce",
]);

/** Field keys holding one asset reference — the gateway path of one
 * image, edited through the asset manager (mirrors proseFieldKeys). */
export const assetFieldKeys = new Set(["illustration"]);

/** A Markdown image destination, angle-bracketed forms included. */
const MARKDOWN_IMAGE = /!\[[^\]]*\]\(\s*(<[^>]*>|[^)\s]+)(?:\s+"[^"]*")?\s*\)/g;

export type ParsedAssetReferences = {
  /** Asset ids the fields reference, deduplicated, first-seen order. */
  assetIds: string[];
  /** Image destinations that are not an asset path, with their field
   * key — a save carrying any of them is refused (`fields_invalid`). */
  foreign: Array<{ key: string; destination: string }>;
};

/**
 * The asset references of a record's fields (assets change, decision 1):
 * the values of asset-typed fields plus the image destinations of prose
 * fields (with or without a title). Each destination resolves like the
 * renderer would (angle brackets, percent-encoding, dot segments,
 * absolute URLs); one landing on the exact `/api/assets/<uuid>` form
 * contributes its asset id, anything else is foreign. Plain links are
 * not images and stay ignored.
 */
export function parseAssetReferences(
  fields: Record<string, unknown>,
): ParsedAssetReferences {
  const assetIds: string[] = [];
  const foreign: ParsedAssetReferences["foreign"] = [];
  const consider = (key: string, destination: string): void => {
    const id = assetIdOfDestination(destination);
    if (id === null) {
      foreign.push({ key, destination });
    } else if (!assetIds.includes(id.toLowerCase())) {
      assetIds.push(id.toLowerCase());
    }
  };
  for (const [key, value] of Object.entries(fields)) {
    if (typeof value !== "string") continue;
    if (assetFieldKeys.has(key)) {
      consider(key, value);
    } else if (proseFieldKeys.has(key)) {
      for (const match of value.matchAll(MARKDOWN_IMAGE)) {
        consider(key, match[1] ?? "");
      }
    }
  }
  return { assetIds, foreign };
}

/**
 * The catalog fields the import mapping leaves to the DM: Pitch and
 * Private description stay editable on imported records
 * (srd-catalog-import spec) — everything else the dataset provided
 * (title, tags, the other field values) is read-only between imports.
 */
export const dmAuthoredCatalogKeys = [
  "pitch",
  "private_description",
] as const;
