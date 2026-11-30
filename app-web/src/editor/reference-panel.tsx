import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { fetchExternalRefs, type ExternalRefView } from "../api/external-refs.js";
import { Dialog } from "../components/dialog.js";
import { Field, inputClass } from "../components/form.js";
import { fold, groupRefEntries, type RefEntryGroup } from "../components/ref-grouping.js";

/**
 * The Reference panel (external-references spec; revised after the DM
 * feedback of 2026-11-29): opened from the editor toolbar — a
 * searchable view of the deep-link catalogue with source, kind and name
 * filters. Each entry opens its deep link in a new tab (noopener) and
 * offers inserting a `$name` reference token at the caret. The insert
 * writes the token only: no external content ever enters the field
 * (GOVERNANCE §4). Filters run client-side over one shared catalogue
 * read.
 */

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
    () =>
      [...new Set((catalogue.data ?? []).map((entry) => entry.sourceName))].sort((a, b) =>
        a.localeCompare(b, "fr"),
      ),
    [catalogue.data],
  );
  const kinds = useMemo(
    () =>
      [...new Set((catalogue.data ?? []).map((entry) => entry.kind))].sort((a, b) =>
        a.localeCompare(b, "fr"),
      ),
    [catalogue.data],
  );

  const groups = useMemo(() => groupRefEntries(filtered), [filtered]);

  return (
    <Dialog title={t("referencePanel.title")} onClose={props.onClose}>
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
            onChange={(event) => setKindFilter(event.target.value)}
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
      {props.onInsert && (
        <p className="mt-1 text-xs text-muted">{t("referencePanel.hint")}</p>
      )}
      <CatalogueBody catalogue={catalogue} groups={groups} onInsert={props.onInsert} />
    </Dialog>
  );
}

/**
 * The catalogue body by read state: a failed read states itself and
 * offers a retry, a pending one says so, and only an answered read
 * without a match reads as empty.
 */
function CatalogueBody(props: {
  readonly catalogue: UseQueryResult<ExternalRefView[]>;
  readonly groups: RefEntryGroup[];
  readonly onInsert?: (entry: ExternalRefView) => void;
}) {
  const { t } = useTranslation();
  if (props.catalogue.isError && !props.catalogue.data) {
    return (
      <p role="alert" className="mt-3 text-sm text-radish">
        {t("referencePanel.loadError")}{" "}
        <button
          type="button"
          onClick={() => void props.catalogue.refetch()}
          className="text-accent underline"
        >
          {t("common.retry")}
        </button>
      </p>
    );
  }
  if (props.catalogue.isPending) {
    return <p className="mt-3 text-muted">{t("common.loading")}</p>;
  }
  if (props.groups.length === 0) {
    return <p className="mt-3 text-muted">{t("referencePanel.empty")}</p>;
  }
  return (
    <div className="mt-3 max-h-80 overflow-y-auto pr-1">
      {props.groups.map((group) => (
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
  );
}
