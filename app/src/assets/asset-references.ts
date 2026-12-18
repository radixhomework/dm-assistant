import { Marked, type Tokens } from "marked";
import { parseFragment, type DefaultTreeAdapterTypes } from "parse5";
import { Table } from "@tiptap/extension-table/table";
import {
  assetFieldKeys,
  proseFieldKeys,
  referenceTokenizer,
  typedBlockNames,
  typedBlockTokenizer,
} from "@dm/schemas";

export type ParsedAssetReferences = {
  /** Asset ids the fields reference, deduplicated, first-seen order. */
  assetIds: string[];
  /** Image destinations that are not an asset path, with their field
   * key — a save carrying any of them is refused (`fields_invalid`). */
  foreign: Array<{ key: string; destination: string }>;
};

const EXACT_ASSET_PATH =
  /^\/api\/assets\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

// Use the table tokenizer that TipTap itself registers, plus the app's
// shared tokenizers that can contain or consume image syntax.
const markdown = new Marked();
const tokenizers = [
  Table.config.markdownTokenizer!,
  ...typedBlockNames.map(typedBlockTokenizer),
  referenceTokenizer,
];
for (const { name, level = "inline", start, tokenize } of tokenizers) {
  markdown.use({
    extensions: [{
      name,
      level,
      start: typeof start === "string" ? (src) => src.indexOf(start) : start,
      tokenizer(src, tokens) {
        const lexer = this.lexer;
        const token = tokenize(src, tokens, {
          inlineTokens: (text) => lexer.inlineTokens(text),
          blockTokens(text) {
            // Match TipTap's tokenizer helper: nested blocks must not
            // change the parent lexer's block state.
            const top = lexer.state.top;
            try {
              return lexer.blockTokens(text);
            } finally {
              lexer.state.top = top;
            }
          },
        });
        // The TipTap table tokenizer returns the Marked token produced
        // by blockTokens above; its public type is broader than Marked's.
        if (token?.type && token.raw) return token as Tokens.Generic;
      },
    }],
  });
}

function collectHtmlImages(html: string, destinations: string[]): void {
  const fragment = parseFragment(html, { scriptingEnabled: false });
  const pending: DefaultTreeAdapterTypes.ChildNode[] = fragment.childNodes.toReversed();
  while (pending.length > 0) {
    const node = pending.pop()!;
    if ("tagName" in node && node.tagName === "img") {
      const src = node.attrs.find((attr) => attr.name === "src")?.value;
      // The editor's image parse rule is img[src] with data URLs disabled.
      if (src !== undefined && !src.startsWith("data:")) destinations.push(src);
    }
    if ("childNodes" in node) {
      for (let i = node.childNodes.length - 1; i >= 0; i--) pending.push(node.childNodes[i]!);
    }
  }
}

/**
 * The image destinations of a prose field, read where the editor reads
 * them: the editor's own Markdown lexer (marked) fed the tokenizers it
 * registers — TipTap's table tokenizer, and the typed blocks and
 * references shared through `@dm/schemas` — and, for the images the
 * editor reads from block-level HTML, an HTML5 parser applying its
 * `img[src]` rule. What is no image for the editor is none here (text
 * in code, inline or commented HTML); what is one for it is tracked
 * wherever it sits (PR reviews of 2026-12-10 to 2026-12-12: the scan
 * kept diverging from the renderer on each).
 */
function imageDestinations(prose: string): string[] {
  const destinations: string[] = [];
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    if (value === null || typeof value !== "object") return;
    const token = value as { type?: unknown; href?: unknown; block?: unknown; text?: unknown };
    if (token.type === "image") {
      // What an image token holds is its alternative text, rendered as
      // text: an image written there displays nothing (PR review of
      // 2026-12-11).
      destinations.push(typeof token.href === "string" ? token.href : "");
      return;
    }
    if (token.type === "html" && token.block === true && typeof token.text === "string") {
      // TipTap's Image is a block node; its inline HTML parser drops it.
      collectHtmlImages(token.text, destinations);
      return;
    }
    // Tokens nest under whatever key their block uses (tokens, items,
    // header, rows): the walk stays valid if marked adds a container.
    for (const child of Object.values(value)) visit(child);
  };
  visit(markdown.lexer(prose));
  return destinations;
}

/** The refusal an image destination that is not an asset of the instance gets. */
export const ASSET_REFERENCE_MESSAGE = "an asset reference is the path /api/assets/<uuid>";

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
