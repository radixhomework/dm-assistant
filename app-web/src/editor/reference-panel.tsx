import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { fetchExternalRefs, type ExternalRefView } from "../api/external-refs.js";
import { Dialog } from "../components/dialog.js";
import { Field, inputClass } from "../components/form.js";
import { groupRefEntries } from "../components/ref-grouping.js";

/**
 * The Reference channel (external-references spec): a lookup-only
 * panel opened from the editor toolbar — a searchable view of the
 * deep-link catalogue with source, kind and name filters, each entry
 * opening its deep link in a new tab (noopener). Activating an entry
 * never inserts anything into the record's content: the panel carries
 * no editor interaction at all, only anchors.
 */

/** Folds a string to its accent/case-insensitive form — the client
 * filter keeps the same promise as the search's unaccent matching. */
function fold(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

export function ReferencePanel(props: {
  readonly onClose: () => void;
  /** Inserts the entry's token at the caret (the editor wires it). */
  readonly onInsert?: (entry: ExternalRefView) => void;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [sourceFilter, setSourceFilter] = useState("");
  const [kindFilter, setKindFilter] = useState("");

  const catalogue = useQuery({
    queryKey: ["external-refs"],
    queryFn: () => fetchExternalRefs(),
  });

  const filtered = useMemo(() => {
    const all = catalogue.data ?? [];
    const foldedNeedle = fold(query.trim());
    return all.filter((entry) => {
      if (sourceFilter !== "" && entry.sourceName !== sourceFilter) return false;
      if (kindFilter !== "" && entry.kind !== kindFilter) return false;
      if (foldedNeedle !== "" && !fold(entry.name).includes(foldedNeedle)) return false;
      return true;
    });
  }, [catalogue.data, query, sourceFilter, kindFilter]);

  const sources = useMemo(
    () => [...new Set((catalogue.data ?? []).map((entry) => entry.sourceName))].sort(),
    [catalogue.data],
  );
  const kinds = useMemo(
    () => [...new Set((catalogue.data ?? []).map((entry) => entry.kind))].sort(),
    [catalogue.data],
  );

  const groups = useMemo(
    () => groupRefEntries(filtered),
    [filtered],
  );

  return (
    <Dialog
      title={t("referencePanel.title")}
      onClose={props.onClose}
    >
      <div className="flex flex-wrap gap-2">
        <Field label={t("referencePanel.search")}>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className={inputClass}
          />
        </Field>
        <Field label={t("referencePanel.sourceFilter")}>
          <select
            value={sourceFilter}
            onChange={(event) => setSourceFilter(event.target.value)}
            className={inputClass}
          >
            <option value="">{t("referencePanel.allSources")}</option>
            {sources.map((source) => (
              <option key={source} value={source}>
                {source}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("referencePanel.kindFilter")}>
          <select
            value={kindFilter}
            onChange={(event) => setKindFilter(event.target.value)
            }
            className={inputClass}
          >
            <option value="">{t("referencePanel.allKinds")}</option>
            {kinds.map((kind) => (
              <option key={kind} value={kind}>
                {kind}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <p className="mt-1 text-xs text-muted">{t("referencePanel.lookupOnly")}</p>
      {catalogue.isPending ? (
        <p className="mt-3 text-muted">{t("common.loading")}</p>
      ) : groups.length === 0 ? (
        <p className="mt-3 text-muted">{t("referencePanel.empty")}</p>
      ) : (
        <div className="mt-3 max-h-80 overflow-y-auto pr-1">
          {groups.map((group) => (
            <div key={group.sourceName} className="mt-2 first:mt-0">
              <h3 className="font-display text-base text-ink">{group.sourceName}</h3>
              {group.kinds.map((kind) => (
                <div key={kind.kind} className="mt-1.5">
                  <p className="text-xs text-muted">{kind.kind}</p>
                  <ul className="mt-1 flex flex-col gap-0.5">
                    {kind.entries.map((entry) => (
                      <li key={entry.id} className="flex items-center gap-2">
                        <a
                          href={entry.url}
                          target="_blank"
                          rel="noopener"
                          className="text-accent hover:underline"
                        >
                          {entry.name}
                        </a>
                        {props.onInsert && (
                          <button
                            type="button"
                            aria-label={t("referencePanel.insert", { name: entry.name })}
                            title={t("referencePanel.insert", { name: entry.name })}
                            onClick={() => props.onInsert?.(entry)}
                            className="rounded-md border border-border px-2 py-0.5 text-xs text-muted transition-colors duration-200 hover:bg-background hover:text-ink"
                          >
                            {t("referencePanel.insertShort")}
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </Dialog>
  );
}
