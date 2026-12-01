import Mention from "@tiptap/extension-mention";
import { ReactNodeViewRenderer } from "@tiptap/react";
import type { JSONContent, MarkdownToken } from "@tiptap/core";
import { Markdown } from "@tiptap/markdown";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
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
 *
 * Separation invariant: the plain form has no terminator, so the parser
 * absorbs the letters, digits and dashes that follow a token, and the
 * word-start rule cancels a token glued to a word on its left. The
 * editor never lets either happen: a plugin keeps a space between a
 * token and such text, whatever path brought them together.
 */

/** The plain form's grammar: the single rule deciding bare vs quoted. */
const PLAIN_NAME = /^\p{L}[\p{L}\p{N}-]*$/u;
const PLAIN_TOKEN = /^\$(\p{L}[\p{L}\p{N}-]*)/u;

/** Quoted body: anything but a raw quote or a lone backslash. */
const QUOTED_BODY = /^"((?:[^"\\]|\\.)*)"/;

/** TipTap handles `\\$` on read but does not escape dollars in text on write. */
export const ReferenceMarkdown = Markdown.extend({
  onBeforeCreate(event) {
    this.parent?.(event);
    const manager = this.editor.markdown;
    if (!manager) return;
    const serialize = manager.serialize.bind(manager);

    manager.serialize = (doc) => {
      // Use a marker only in a copy of the text nodes. Passing backslashes
      // directly to TipTap would escape those too. Keep reference nodes,
      // code, and attributes (including link destinations) out of the pass.
      const original = serialize(doc);
      // The marker must not occur anywhere in the document: a marker
      // already in the text moves the choice one step away.
      let marker = "\uE000\uE001";
      let step = 0;
      while (original.includes(marker)) {
        step += 1;
        marker = `\uE000${step}\uE001`;
      }
      let hasMarkers = false;
      function protect(node: JSONContent): JSONContent {
        if (node.type === "codeBlock" || node.marks?.some((mark) => mark.type === "code")) {
          return node;
        }
        if (node.type === "text" && node.text) {
          const text = node.text.replace(/(?<![\p{L}\p{N}])\$(?="|\p{L})/gu, () => {
            hasMarkers = true;
            return marker;
          });
          return { ...node, text };
        }
        return node.content ? { ...node, content: node.content.map(protect) } : node;
      }

      const protectedDoc = protect(doc);
      if (!hasMarkers) return original;
      // Check quoted candidates after rendering: a closing quote can
      // come from another text run or inline node in the same block.
      return serialize(protectedDoc).split("\n\n").map((block) =>
        block.replaceAll(marker, (_match, offset: number) => {
          const end = offset + marker.length;
          return block[end] === '"' && !QUOTED_BODY.test(block.slice(end)) ? "$" : String.raw`\$`;
        }),
      ).join("\n\n");
    };
  },
});

/** Text the plain form would absorb when it follows a token. */
const MERGES_ON_THE_RIGHT = /^[\p{L}\p{N}-]/u;
/** Text that would swallow the trigger when it precedes a token. */
const MERGES_ON_THE_LEFT = /[\p{L}\p{N}]$/u;

/**
 * The text of a bare neighbour: unmarked text only, since a marked one
 * is closed by its own delimiter before it reaches the token — and a
 * separator inserted there would inherit the mark.
 */
function bareText(neighbour: ProseMirrorNode | null): string | null {
  if (!neighbour?.isText || neighbour.marks.length > 0) return null;
  return neighbour.text ?? "";
}

/** Escapes the two characters the quoted body cannot carry raw. */
export function escapeReferenceName(name: string): string {
  return name.replace(/["\\]/g, String.raw`\$&`);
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

  addProseMirrorPlugins() {
    const parent = this.parent?.() ?? [];
    return [
      ...parent,
      // Keeps a token apart from text that would merge with it on
      // reload — typing next to it, deleting the space or the
      // apostrophe between them, inserting from the Reference panel.
      new Plugin({
        key: new PluginKey("referenceSeparator"),
        appendTransaction: (transactions, _oldState, newState) => {
          if (!transactions.some((transaction) => transaction.docChanged)) return null;
          const separators: number[] = [];
          newState.doc.descendants((node, pos, block, index) => {
            // An inline token always sits in a text block.
            if (node.type !== this.type || block === null) return;
            const left = bareText(block.maybeChild(index - 1));
            const right = bareText(block.maybeChild(index + 1));
            if (left !== null && MERGES_ON_THE_LEFT.test(left)) {
              separators.push(pos);
            }
            // On the right, a quoted name already ends with its quote.
            const name = String(node.attrs.id ?? "");
            if (
              right !== null &&
              PLAIN_NAME.test(name) &&
              MERGES_ON_THE_RIGHT.test(right)
            ) {
              separators.push(pos + node.nodeSize);
            }
          });
          if (separators.length === 0) return null;
          const separator = newState.tr;
          // Deepest position first, so the earlier ones stay valid.
          for (const at of separators.sort((a, b) => b - a)) {
            separator.insertText(" ", at);
          }
          return separator;
        },
      }),
    ];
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
