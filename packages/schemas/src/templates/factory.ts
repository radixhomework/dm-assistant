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

/**
 * Markdown image scanning, in two simple passes instead of one
 * alternation-heavy regex (S5843): titles are stripped first (single
 * or double quoted), then the bare image node matches — alt text may
 * carry one level of brackets (the editor names images after the file
 * stem: `map[1].png` → `![map[1]](...)`), and the destination may be
 * angle-bracketed.
 */
const MARKDOWN_TITLE = /(\]\(\s*(?:<[^>]*>|[^)\s]+))(?:\s+(?:"[^"]*"|'[^']*'))\s*\)/g;
const MARKDOWN_IMAGE = /!\[([^\][]*(?:\[[^\][]*\][^\][]*)*)\]\(\s*(<[^>]*>|[^)\s]+)\s*\)/g;

/**
 * Fenced and inline code: image-like text inside is not an image. A
 * A backslash before a backtick does not escape it inside a code
 * span (CommonMark): the delimiter backticks are simply those not
 * preceded by a backslash.
 */
const FENCED_CODE = /```[\s\S]*?```/g;
/**
 * A delimiter backtick: not preceded by a backslash (a backslash
 * outside code escapes it into a literal backtick). Inside a code
 * span, backslash escapes do not work — every backtick closes.
 */
/**
 * Removes the code of the prose so the image scan only sees real
 * Markdown nodes: fenced code first, then a scan of the inline spans.
 * Delimiters: a backtick preceded by a backslash outside code is a
 * literal backtick (escaped, never opens a span); inside a span,
 * backslash escapes do not work - every backtick closes (CommonMark).
 * A trailing unmatched opener renders as literal text, so its content
 * stays in the scan (PR review of 2026-12-07).
 */
function stripCode(markdown: string): string {
  const text = markdown.replace(FENCED_CODE, " ");
  let out = "";
  let inSpan = false;
  let escaped = false;
  for (const ch of text) {
    if (inSpan) {
      if (ch === "`") inSpan = false;
      continue;
    }
    if (escaped) {
      escaped = false;
      out += ch;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      out += ch;
      continue;
    }
    if (ch === "`") {
      inSpan = true;
      continue;
    }
    out += ch;
  }
  return out;
}

export type ParsedAssetReferences = {
  /** Asset ids the fields reference, deduplicated, first-seen order. */
  assetIds: string[];
  /** Image destinations that are not an asset path, with their field
   * key — a save carrying any of them is refused (`fields_invalid`). */
  foreign: Array<{ key: string; destination: string }>;
};

const EXACT_ASSET_PATH =
  /^\/api\/assets\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

/**
 * The asset references of a record's fields (assets change, decision 1):
 * the values of asset-typed fields plus the image destinations of prose
 * fields — with or without a title (single or double quoted), alt text
 * included. The destination must be the exact `/api/assets/<uuid>`
 * literal: anything else is foreign and refuses the save. Image-like
 * text inside fenced or inline code is not an image, and plain links
 * stay ignored.
 */
export function parseAssetReferences(
  fields: Record<string, unknown>,
): ParsedAssetReferences {
  const assetIds: string[] = [];
  const foreign: ParsedAssetReferences["foreign"] = [];
  const consider = (key: string, rawDestination: string): void => {
    // The angle brackets and their whitespace are Markdown delimiters,
    // not part of the destination (PR review of 2026-12-07).
    let destination = rawDestination.trim();
    if (destination.startsWith("<") && destination.endsWith(">")) {
      destination = destination.slice(1, -1).trim();
    }
    const match = EXACT_ASSET_PATH.exec(destination);
    if (match === null) {
      foreign.push({ key, destination });
    } else if (!assetIds.includes(match[1]!.toLowerCase())) {
      assetIds.push(match[1]!.toLowerCase());
    }
  };
  for (const [key, value] of Object.entries(fields)) {
    if (typeof value !== "string") continue;
    if (assetFieldKeys.has(key)) {
      consider(key, value);
    } else if (proseFieldKeys.has(key)) {
      const prose = stripCode(value).replace(MARKDOWN_TITLE, "$1)");
      for (const match of prose.matchAll(MARKDOWN_IMAGE)) {
        consider(key, match[2] ?? "");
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
