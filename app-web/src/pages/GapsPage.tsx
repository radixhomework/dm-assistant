import { useNavigate, useSearch } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { fetchGaps, type GapRecordGroup } from "../api/gaps.js";
import { categoryLabelKey } from "../categories.js";
import { RecordTitleLink } from "../components/record-title-link.js";
import { useRequireAuth } from "./useRequireAuth.js";
import { catalogTemplates, worldTemplates } from "../types.js";

/**
 * The `[TO BE SPECIFIED]` inventory (gap-inventory capability): the
 * pending markers grouped by record — report-only, resolution is the
 * DM's edit (charter rule 2). Same shell as the search page: sticky
 * header, one filter row, one status line, one list. Outside the
 * sidebar contract (design decision 13) — the shell stays untouched.
 */
export function GapsPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { ready } = useRequireAuth();
  const params = useSearch({ from: "/gaps" });
  const type = params.type ?? "";
  const inventory = useQuery({
    queryKey: ["gaps", type],
    queryFn: () => fetchGaps({ type: type || undefined }),
    enabled: ready,
  });

  function setType(value: string) {
    void navigate({
      to: "/gaps",
      search: (previous: { type?: string }) => ({
        ...previous,
        type: value === "" ? undefined : value,
      }),
      replace: true,
    });
  }

  if (!ready) return null;
  const groups = inventory.data?.records ?? [];
  const markerCount = inventory.data?.markerCount ?? 0;
  let status;
  if (inventory.isPending) {
    status = t("common.loading");
  } else if (inventory.isError) {
    status = t("gaps.error");
  } else if (groups.length === 0) {
    // An empty type filter only says that this category is clean.
    status = type
      ? t("gaps.emptyFiltered", { type: t(categoryLabelKey(type)) })
      : t("gaps.empty");
  } else {
    status = `${t("gaps.count", { count: markerCount })} ${t("gaps.records", { count: groups.length })}`;
  }

  return (
    <div>
      <div className="sticky top-0 z-10 -mx-6 flex items-center justify-between gap-4 border-b border-border bg-background px-6 pb-3 pt-5">
        <h1 className="font-display text-4xl font-semibold text-ink">
          {t("gaps.title")}
        </h1>
      </div>

      <div className="mt-6 flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-sm text-muted">
            {t("search.filterType")}
            <select
              value={type}
              onChange={(event) => setType(event.target.value)}
              className="rounded-md border border-border bg-surface px-2 py-1 text-ink"
            >
              <option value="">{t("search.allTypes")}</option>
              {[...worldTemplates, ...catalogTemplates, "campaign", "chapter", "scene"].map(
                (template) => (
                  <option key={template} value={template}>
                    {t(categoryLabelKey(template))}
                  </option>
                ),
              )}
            </select>
          </label>
        </div>
      </div>

      <p className="mt-6 text-muted">
        <output aria-atomic="true">{status}</output>
        {inventory.isError && (
          <>
            {" "}
            <button
              type="button"
              onClick={() => void inventory.refetch()}
              className="text-accent underline"
            >
              {t("common.retry")}
            </button>
          </>
        )}
      </p>

      {inventory.isSuccess && groups.length > 0 && (
        <ul className="mt-2">
          {groups.map((group) => (
            <GapRecordRow key={group.id} group={group} />
          ))}
        </ul>
      )}
    </div>
  );
}

/** The label of the field a marker sits in: a plain field reads its own
 * label; the `era` of a calendar date (`start.era`) reads "Start — Era". */
function markerFieldLabel(t: (key: string) => string, fieldKey: string): string {
  const base = fieldKey.endsWith(".era") ? fieldKey.slice(0, -".era".length) : fieldKey;
  const label = t(`fields.${base}`);
  return base === fieldKey ? label : `${label} — ${t("fields.era")}`;
}

/** One record group: the title links through the shared record-row
 * affordance; each pending marker reads "Field label — note", the
 * note verbatim as the DM wrote it (report-only, charter rule 2). */
function GapRecordRow(props: { readonly group: GapRecordGroup }) {
  const { t } = useTranslation();
  return (
    <li className="border-b border-border py-3">
      <div className="flex items-baseline gap-2">
        <RecordTitleLink id={props.group.id} title={props.group.title} />
        <span className="text-sm text-muted">
          {t(categoryLabelKey(props.group.type))}
        </span>
        <span className="ml-auto text-sm text-muted">
          ({props.group.markers.length})
</span>
      </div>
      <ul className="mt-1 flex flex-col gap-1">
        {props.group.markers.map((marker, index) => (
          <li
            key={`${marker.fieldKey}:${marker.note}:${index}`}
            className="text-sm text-muted"
          >
            <span className="text-ink">{markerFieldLabel(t, marker.fieldKey)}</span>
            {marker.note.length > 0 && <span> — {marker.note}</span>}
          </li>
        ))}
      </ul>
    </li>
  );
}
