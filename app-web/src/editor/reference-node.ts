import Mention from "@tiptap/extension-mention";
import { ReactNodeViewRenderer } from "@tiptap/react";
import type { MarkdownToken } from "@tiptap/core";
import { ReferenceTokenView } from "./reference-view.js";

/**
 * `$name` reference-token node (external-references spec, DM feedback
 * 2026-11-29): the `$` trigger autocompletes the catalogue; the token
 * carries the entry's name and serializes to markdown `$name` — the
 * quoted `$"name with spaces"` form when the name carries whitespace.
 *
 * Resolution is render-time (the catalogue stays the single source of
 * truth, GOVERNANCE §4 links-only): the React node view resolves every
 * enabled entry matching the name and renders them as source-labeled
 * inline links — no match renders marked plain text (dead-mention
 * philosophy).
 *
 * Tokenizer rules (mirroring the mention's word-start discipline):
 * - the quoted form `$"..."` matches names with whitespace;
 * - the plain form requires a letter first (`$Goblin`, `$epee-courte`)
 *   so dollar amounts ("$5") stay text;
 * - word-start: `$` directly glued to a letter or digit (`coût$x`,
 *   `10$environ`) stays text — the trigger must start its own word.
 */
export const ReferenceToken = Mention.extend({
  // A distinct node name — the extension derives from Mention but must
  // not collide with the record mention in the schema.
  name: "reference",
  markdownTokenName: "reference",

  addNodeView() {
    return ReactNodeViewRenderer(ReferenceTokenView);
  },

  markdownTokenizer: {
    name: "reference",
    level: "inline",
    start(src: string): number {
      // `$` followed by a quote (spaced form) or a letter (plain form).
      const re = /\$(?="|\p{L})/gu;
      const match = re.exec(src);
      return match === null ? -1 : match.index;
    },
    tokenize(
      src: string,
      tokens: MarkdownToken[] = [],
    ): MarkdownToken | undefined {
      if (!src.startsWith("$")) return undefined;
      // Word-start rule, enforced at tokenization: the character before
      // the trigger lives at the end of the last text token — a letter
      // or digit there keeps the whole thing as text (dollar amounts
      // glued to a word, `10$environ`, never tokenize).
      const last = tokens.at(-1) as { type?: string; text?: string } | undefined;
      if (last?.type === "text" && /[\p{L}\p{N}]$/u.test(last.text ?? "")) {
        return undefined;
      }
      // Spaced form: `$"name with spaces"`.
      const quoted = /^"([^"$]+)"/.exec(src.slice(1));
      if (quoted) {
        return {
          type: "reference",
          raw: `$"${quoted[1]}"`,
          text: quoted[1],
          name: quoted[1],
        };
      }
      // Plain form: a letter first, then no whitespace, `$` or quote.
      const plain = /^\$(\p{L}[^\s$"]*)/u.exec(src);
      if (plain) {
        return {
          type: "reference",
          raw: plain[0],
          text: plain[0],
          name: plain[1],
        };
      }
      return undefined;
    },
  },

  parseMarkdown(token, helpers) {
    return helpers.createNode("reference", { id: token.name, label: token.name });
  },

  renderMarkdown(node) {
    const name = String(node.attrs?.id ?? "");
    return /\s/.test(name) ? `$"${name}"` : `$${name}`;
  },
});
