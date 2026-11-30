import Mention from "@tiptap/extension-mention";
import { ReactNodeViewRenderer } from "@tiptap/react";
import type { MarkdownToken } from "@tiptap/core";
import { ReferenceTokenView } from "./reference-view.js";

/**
 * `$name` reference-token node (external-references spec, DM feedback
 * 2026-11-29): the `$` trigger autocompletes the catalogue; the token
 * carries the entry's name (the official `id` attribute) and serializes
 * to markdown in one of two forms.
 *
 * Resolution is render-time (the catalogue stays the single source of
 * truth, GOVERNANCE §4 links-only): the React node view resolves every
 * enabled entry matching the name and renders them as inline links — no
 * match renders marked plain text (dead-mention philosophy).
 *
 * Serialization grammar — a name goes bare only when the tokenizer can
 * read it back exactly (round-trip review, CodeRabbit round 4):
 * - plain form `$name`: a letter first, then letters, digits and dashes.
 *   Sentence punctuation stays outside the token, so `$Goblin.` keeps
 *   the name `Goblin` across saves;
 * - quoted form `$"name"`: everything else — whitespace, punctuation,
 *   a leading digit (`3d6`). A backslash escapes the next character, so
 *   names carrying a quote or a backslash survive the round trip.
 *
 * Word-start rule: `$` glued to a letter or a digit (`coût$x`,
 * `10$environ`) stays text — the trigger must start its own word — and a
 * digit right after `$` is an amount (`$5`), never a token.
 */

/** The plain form's grammar: the single rule deciding bare vs quoted. */
const PLAIN_NAME = /^\p{L}[\p{L}\p{N}-]*$/u;
const PLAIN_TOKEN = /^\$(\p{L}[\p{L}\p{N}-]*)/u;

/** Quoted body: anything but a raw quote or a lone backslash. */
const QUOTED_BODY = /^"((?:[^"\\]|\\.)*)"/;

/** Escapes the two characters the quoted body cannot carry raw. */
export function escapeReferenceName(name: string): string {
  return name.replace(/["\\]/g, "\\$&");
}

export function unescapeReferenceName(body: string): string {
  return body.replace(/\\(.)/g, "$1");
}

export const ReferenceToken = Mention.extend({
  // A distinct node name — the extension derives from Mention but must
  // not collide with the record mention in the schema.
  name: "reference",
  markdownTokenName: "reference",

  addAttributes() {
    // The trigger char rides on an attribute: the inherited Backspace
    // shortcut replaces a deleted token with it, to reopen the
    // suggestion popup. Left at the Mention default ("@"), deleting a
    // reference would reopen the record-mention popup instead. The
    // other parent attributes stay untouched.
    const parent = (this.parent?.() ?? {}) as Record<string, object>;
    return {
      ...parent,
      mentionSuggestionChar: {
        ...(parent.mentionSuggestionChar as object | undefined),
        default: "$",
      },
    };
  },

  addNodeView() {
    return ReactNodeViewRenderer(ReferenceTokenView);
  },

  markdownTokenizer: {
    name: "reference",
    level: "inline",
    start(src: string): number {
      // `$` followed by a quote (quoted form) or a letter (plain form).
      const match = /\$(?="|\p{L})/u.exec(src);
      return match === null ? -1 : match.index;
    },
    tokenize(
      src: string,
      tokens: MarkdownToken[] = [],
    ): MarkdownToken | undefined {
      if (!src.startsWith("$")) return undefined;
      // Word-start rule, enforced at tokenization: marked advances one
      // character at a time through plain text, so the character before
      // the trigger lives at the end of the last text token — a letter
      // or digit there keeps the whole thing as text.
      const last = tokens.at(-1) as { type?: string; text?: string } | undefined;
      if (last?.type === "text" && /[\p{L}\p{N}]$/u.test(last.text ?? "")) {
        return undefined;
      }
      const quoted = QUOTED_BODY.exec(src.slice(1));
      if (quoted) {
        return {
          type: "reference",
          raw: `$"${quoted[1]}"`,
          text: quoted[1],
          name: unescapeReferenceName(quoted[1]),
        };
      }
      const plain = PLAIN_TOKEN.exec(src);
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
    return PLAIN_NAME.test(name) ? `$${name}` : `$"${escapeReferenceName(name)}"`;
  },
});
