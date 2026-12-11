import { Lexer } from "marked";
import { assetFieldKeys, proseFieldKeys } from "@dm/schemas";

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
 * The image destinations of a prose field, read where the editor reads
 * them: the record editor renders Markdown through `@tiptap/markdown`,
 * whose parser is `marked`, so its lexer gives exactly the image
 * tokens the renderer shows. What is no image for it is none here —
 * code spans and code blocks, an escaped `!`, a code span between a
 * label and its destination; what is one for it is tracked wherever
 * it sits — lists, quotes, tables, link labels, reference definitions,
 * after a literal unmatched backtick (PR review of 2026-12-10: the
 * hand-written scanner kept diverging from CommonMark on each).
 */
function imageDestinations(prose: string): string[] {
  const destinations: string[] = [];
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    if (value === null || typeof value !== "object") return;
    const token = value as { type?: unknown; href?: unknown };
    if (token.type === "image") {
      // What an image token holds is its alternative text, rendered as
      // text: an image written there displays nothing (PR review of
      // 2026-12-11).
      destinations.push(typeof token.href === "string" ? token.href : "");
      return;
    }
    // Tokens nest under whatever key their block uses (tokens, items,
    // header, rows): the walk stays valid if marked adds a container.
    for (const child of Object.values(value)) visit(child);
  };
  visit(Lexer.lex(prose));
  return destinations;
}

/**
 * The asset references of a record's fields (assets change, decision
 * 1): the values of asset-typed fields plus the image destinations of
 * prose fields. The destination must be the exact `/api/assets/<uuid>`
 * literal: anything else is foreign and refuses the save. Plain links
 * stay ignored.
 */
export function parseAssetReferences(fields: Record<string, unknown>): ParsedAssetReferences {
  const assetIds: string[] = [];
  const foreign: ParsedAssetReferences["foreign"] = [];
  const consider = (key: string, destination: string): void => {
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
      for (const destination of imageDestinations(value)) consider(key, destination);
    }
  }
  return { assetIds, foreign };
}
