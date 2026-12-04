import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

/**
 * Gap markers in the reading view (gap-inventory capability): the
 * literal `[TO BE SPECIFIED: note]` renders as a badge — the
 * file-question icon, then the note in italics (the icon alone for a
 * bare marker). A decoration paints over the text: the stored
 * markdown, the copied text and the editing view keep the literal
 * marker untouched, so nothing here can drift the round trip.
 *
 * The editor document holds the marker unescaped (the markdown parser
 * consumes the backslashes the serializer writes), hence a simpler
 * pattern than the backend detector.
 */

const MARKER = /\[TO BE SPECIFIED(?::\s*([^\]]*))?\]/g;

/** The icon widget: lucide's FileQuestion, drawn inline in the
 * document's own color (no external asset, no icon font). */
function badgeDom(): HTMLElement {
  const svgNS = "http://www.w3.org/2000/svg";
  const badge = document.createElement("span");
  badge.className = "gap-marker-badge";
  badge.setAttribute("aria-hidden", "true");
  badge.contentEditable = "false";
  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  for (const d of [
    "M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z",
    "M9 9.5a3 2.5 0 016 0c0 2-2 2-3 3.5",
    "M12 17h.01",
  ]) {
    const path = document.createElementNS(svgNS, "path");
    path.setAttribute("d", d);
    svg.appendChild(path);
  }
  badge.appendChild(svg);
  return badge;
}

/** The marker decorations of one document. */
export function gapMarkerDecorations(doc: ProseMirrorNode): DecorationSet {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    // Keep descending through the non-text nodes: returning false there
    // would skip their text children.
    if (!node.isText || !node.text) return true;
    for (const match of node.text.matchAll(MARKER)) {
      const start = pos + match.index;
      const end = start + match[0].length;
      decorations.push(Decoration.widget(start, badgeDom));
      const hasNote = match[1] !== undefined && match[1].length > 0;
      // The note starts after the colon and any spaces; the marker is
      // LITERAL [+ ":" + spaces + note] + "]".
      const noteStart = start + match[0].length - (match[1]?.length ?? 0) - 1;
      // The literal words, the colon and the brackets leave the page
      // visually; they stay in the document for copy, search and the
      // round trip.
      decorations.push(
        Decoration.inline(start, hasNote ? noteStart : end - 1, { class: "gap-marker-literal" }),
      );
      decorations.push(Decoration.inline(end - 1, end, { class: "gap-marker-literal" }));
      if (hasNote) {
        decorations.push(
          Decoration.inline(noteStart, noteStart + match[1].length, { class: "gap-marker-note" }),
        );
      }
    }
    return false;
  });
  return DecorationSet.create(doc, decorations);
}

/** Reading-mode-only: while editing, the DM sees the literal marker. */
export const GapMarkerHighlight = Extension.create({
  name: "gapMarkerHighlight",

  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      new Plugin({
        key: new PluginKey("gapMarkerHighlight"),
        props: {
          decorations(state) {
            return editor.isEditable ? null : gapMarkerDecorations(state.doc);
          },
        },
      }),
    ];
  },
});
