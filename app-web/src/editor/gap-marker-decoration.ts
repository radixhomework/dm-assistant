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

/** The icon widget: lucide's FileQuestion (lucide-react 1.72.0, ISC),
 * drawn inline in the document's own color â€” no external asset, no
 * icon font. */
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

// LITERAL + optional ":<note>" + "]". One `[^\]]*` at most and no two
// quantifiers that can match the same character side by side: the
// pattern stays linear in the input length.
const MARKER = /\[TO BE SPECIFIED(?::([^\]]*))?\]/g;

/** A text node's extent inside a run: where it starts in the run's
 * concatenated text and where it starts in the document. */
type Segment = { runStart: number; docStart: number; length: number };

/** The document position of an offset inside the run. */
function docPos(segments: Segment[], offset: number): number {
  for (const segment of segments) {
    if (offset < segment.runStart + segment.length) {
      return segment.docStart + (offset - segment.runStart);
    }
  }
  // A run always holds at least one text node.
  return (segments.at(-1)?.docStart ?? 0) + (segments.at(-1)?.length ?? 0);
}

/** One decoration per text node the [from, to) run range touches: an
 * inline decoration is emitted for each node's share of the range. */
function decorateRange(
  segments: Segment[],
  from: number,
  to: number,
  className: string,
  out: Decoration[],
): void {
  for (const segment of segments) {
    const segEnd = segment.runStart + segment.length;
    const overlapFrom = Math.max(from, segment.runStart);
    const overlapTo = Math.min(to, segEnd);
    if (overlapFrom < overlapTo) {
      out.push(
        Decoration.inline(
          segment.docStart + (overlapFrom - segment.runStart),
          segment.docStart + (overlapTo - segment.runStart),
          { class: className },
        ),
      );
    }
  }
}

/**
 * The markers of one contiguous run of text nodes. Formatting splits a
 * marker into several text nodes (a note half in bold is two), so the
 * pattern runs over the run's concatenated text and each match maps
 * back to the nodes it spans.
 */
function decorateRun(run: string, segments: Segment[], out: Decoration[]): void {
  for (const match of run.matchAll(MARKER)) {
    const start = match.index;
    const end = start + match[0].length;
    const group = match[1] ?? "";
    const note = group.trim();
    out.push(Decoration.widget(docPos(segments, start), badgeDom));
    if (note.length === 0) {
      decorateRange(segments, start, end, "gap-marker-literal", out);
      continue;
    }
    const noteEnd = end - 1 - (group.length - group.trimEnd().length);
    const noteStart = noteEnd - note.length;
    // The literal words, the colon and the brackets leave the page
    // visually; they stay in the document for copy, search and the
    // round trip.
    decorateRange(segments, start, noteStart, "gap-marker-literal", out);
    decorateRange(segments, noteStart, noteEnd, "gap-marker-note", out);
    decorateRange(segments, noteEnd, end, "gap-marker-literal", out);
  }
}

/** The marker decorations of one document. */
export function gapMarkerDecorations(doc: ProseMirrorNode): DecorationSet {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    let run = "";
    let segments: Segment[] = [];
    const flush = () => {
      if (run.length > 0) decorateRun(run, segments, decorations);
      run = "";
      segments = [];
    };
    // Inline content only; anything but text (a mention, a line break,
    // an atom) ends the run — a marker never spans such a node.
    node.forEach((child, offset) => {
      if (!child.isText || !child.text) {
        flush();
        return;
      }
      const docStart = pos + 1 + offset;
      segments.push({ runStart: run.length, docStart, length: child.text.length });
      run += child.text;
    });
    flush();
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
