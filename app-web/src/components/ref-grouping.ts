import type { ExternalRefView } from "../api/external-refs.js";

/**
 * Every listing of the external-references catalogue groups entries
 * by source, then by kind, alphabetically (external-references spec) —
 * the backend orders the rows source → kind → name, both consumers
 * (admin tab and Reference channel) derive the nested display from it.
 */

export type RefEntryGroup = {
  sourceName: string;
  kinds: Array<{ kind: string; entries: ExternalRefView[] }>;
};

/** Folds a string to its accent/case-insensitive form — the client
 * filter keeps the same promise as the backend's unaccent matching. */
export function fold(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

export function groupRefEntries(entries: ExternalRefView[]): RefEntryGroup[] {
  const groups: RefEntryGroup[] = [];
  let current: RefEntryGroup | null = null;
  for (const entry of entries) {
    if (!current || current.sourceName !== entry.sourceName) {
      current = { sourceName: entry.sourceName, kinds: [] };
      groups.push(current);
    }
    const kind = current.kinds.at(-1);
    if (kind && kind.kind === entry.kind) {
      kind.entries.push(entry);
    } else {
      current.kinds.push({ kind: entry.kind, entries: [entry] });
    }
  }
  return groups;
}
