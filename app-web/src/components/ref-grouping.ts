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
  // Entries arrive ordered source → kind → name (the backend's ORDER
  // BY), so the open group is always the last one built.
  const groups: RefEntryGroup[] = [];
  for (const entry of entries) {
    let group = groups.at(-1);
    if (group?.sourceName !== entry.sourceName) {
      group = { sourceName: entry.sourceName, kinds: [] };
      groups.push(group);
    }
    const kind = group.kinds.at(-1);
    if (kind?.kind === entry.kind) {
      kind.entries.push(entry);
    } else {
      group.kinds.push({ kind: entry.kind, entries: [entry] });
    }
  }
  return groups;
}
