/**
 * Template schema factory: the shared shape every per-template file uses.
 * 
 * template() wraps a strict fields object (validated against the fields
 * JSONB) plus reference declarations — references live in the
 * relationships table with kind equal to their field key, never in the
 * fields JSONB. catalogSchema() derives the shared catalog body.
 */

import { z } from "zod";
import { assetReferenceSchema } from "./vocabulary.js";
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
 * `refine` adds a rule across several fields of one record (an issue
 * names the field it concerns).
 */
export function template(
  fields: Record<string, z.ZodType>,
  references: Record<string, ReferenceDeclaration> = {},
  refine?: (value: Record<string, unknown>, ctx: z.RefinementCtx) => void,
): TemplateSchema {
  const object = z.object(fields).strict();
  return { fields: refine ? object.superRefine(refine) : object, references };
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
