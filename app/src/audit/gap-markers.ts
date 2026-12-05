import { textFields } from "../search/search-index.js";

/**
 * Gap-marker detection (gap-inventory capability): the canonical
 * structured marker `[TO BE SPECIFIED]` and its annotated form
 * `[TO BE SPECIFIED: <note>]`, matched with the LITERAL, case-sensitive
 * spelling — a lowercase variant or bracketed text that merely starts
 * the same way (`[TO BE SPECIFIEDX]`, `[see SPECIFIED rules]`) is not a
 * marker. Gaps are marked, never filled (charter rule 2): detection
 * only reports; nothing writes.
 *
 * The scan rides the same field selection as the search index
 * (`textFields` — registry-declared prose and short-text values), so a
 * field the DM can read as text is a field the inventory can audit.
 */

// The `\\?` before the closer absorbs the markdown escape the editor's
// serializer writes (`\[TO BE SPECIFIED\]`): typed in the rich-text
// editor, the marker stores escaped and must still be inventoried.
const GAP_MARKER = /\[TO BE SPECIFIED(?::[^\]]*)?\\?\]/g;

export type GapMarker = {
  /** The registry field key carrying the marker (rendered through the
   * `fields.*` i18n labels client-side, like every sheet row). */
  fieldKey: string;
  /** The note after the colon; empty for a bare marker. */
  note: string;
};

/** Every pending marker in a record's text fields, one entry per
 * occurrence (a field carrying the marker twice reports twice — the
 * multiplicity is a real signal, the counts stay honest). */
export function detectGapMarkers(fields: unknown): GapMarker[] {
  const markers: GapMarker[] = [];
  for (const [fieldKey, value] of textFields(fields)) {
    // matchAll clones the shared /g regex — no lastIndex leakage.
    for (const match of value.matchAll(GAP_MARKER)) {
      const annotation = match[0].slice("[TO BE SPECIFIED".length, -1);
      markers.push({
        fieldKey,
        // The colon is separator syntax, not note content — `[TO BE
        // SPECIFIED: founding date]` notes "founding date". The editor's
        // markdown serializer escapes the brackets (`\[TO BE SPECIFIED:
        // founding date\]`): the escaped closer then rides inside the
        // match and is stripped from the note.
        note: annotation.startsWith(":")
          ? annotation.slice(1).trim().replace(/\\$/, "")
          : "",
      });
    }
  }
  return markers;
}
