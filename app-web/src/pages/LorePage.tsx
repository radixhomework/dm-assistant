import { useQuery } from "@tanstack/react-query";
import { SlugTitleFields } from "../components/slug-fields.js";
import { Dialog } from "../components/dialog.js";
import { Field, inputClass } from "../components/form.js";
import { formString } from "../forms.js";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { FilePlus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../api/client.js";
import { fetchTags } from "../api/search.js";
import { gapInventoryOptions } from "../api/gaps.js";
import { useSlugAutoFill } from "../slug.js";
import { catalogIcons, categoryIcons } from "../categories.js";
import { useRequireAuth } from "./useRequireAuth.js";
import { catalogTemplates, worldTemplates, type Entity } from "../types.js";

export function LorePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { ready } = useRequireAuth();
  const slugFields = useSlugAutoFill();
  // A "Nouvelle fiche" button from any record page lands here with
  // ?new=1 — the creation form opens straight away, on that record's
  // type when the URL names one (?type=), on the first type otherwise.
  const search = useSearch({ from: "/lore" });
  const records = useQuery({
    queryKey: ["lore-records"],
    queryFn: () => api<Entity[]>("/api/records?perimeter=world"),
    enabled: ready,
    retry: false,
  });
  const [creating, setCreating] = useState(search.new === true);
  const [defaultType, setDefaultType] = useState(search.new ? search.type : undefined);
  // Categories start collapsed; the set tracks the expanded ones.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  // The tag filter narrows every category at once (client-side — the
  // page already holds the full world-perimeter list).
  const [tagFilter, setTagFilter] = useState("");
  const tags = useQuery({ queryKey: ["tags"], queryFn: fetchTags, enabled: ready });
  // The pending-gap count rides the same inventory the /gaps page
  // renders — one endpoint, one cache key family. The header already
  // holds the count: the shared options keep this mount from refetching
  // it, which would hide the header's count while the request runs.
  const gaps = useQuery({ ...gapInventoryOptions, enabled: ready });

  if (!ready) return null;
  if (records.isPending) return <p className="text-muted">{t("common.loading")}</p>;

  const list = records.data ?? [];
  const byType = new Map<string, Entity[]>();
  for (const record of list) {
    byType.set(record.type, [...(byType.get(record.type) ?? []), record]);
  }

  async function onCreate(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const form = new FormData(event.currentTarget);
    try {
      const created = await api<{ id: string }>("/api/records", {
        method: "POST",
        body: {
          slug: formString(form, "slug"),
          type: formString(form, "type"),
          perimeter: "world",
          title: formString(form, "title"),
        },
      });
      setCreating(false);
      slugFields.reset();
      await records.refetch();
      // Straight into editing the freshly created record.
      void navigate({
        to: "/lore/$id",
        params: { id: created.id },
        search: { edit: true },
      });
    } catch (submitError) {
      setError(String(submitError));
    }
  }

  return (
    <div>
      <div className="sticky top-0 z-10 -mx-6 flex items-center justify-between gap-4 border-b border-border bg-background px-6 pb-3 pt-5">
        <h1 className="font-display text-4xl font-semibold text-ink">
          {t("lore.title")}
        </h1>
        <button
          type="button"
          onClick={() => {
            if (!creating) {
              slugFields.reset();
              setDefaultType(undefined);
            }
            setCreating((value) => !value);
          }}
          className="shrink-0 rounded-md bg-primary p-2 text-background transition-colors duration-200 hover:bg-accent"
          title={t("lore.newRecord")}
          aria-label={t("lore.newRecord")}
        >
          <FilePlus className="size-4" aria-hidden />
        </button>
      </div>

      {/* The gap-inventory entry point (spec: the Lore page links to
       * /gaps showing the pending count). */}
      <div className="mt-4 flex items-baseline gap-2 text-sm">
        <Link to="/gaps" className="text-accent hover:underline">
          {t("gaps.title")}
        </Link>
        {gaps.data && <span className="text-muted">({gaps.data.markerCount})</span>}
      </div>


      {creating && (
        <Dialog title={t("lore.newRecord")} onClose={() => {
          setCreating(false);
          setError(null);
          slugFields.reset();
        }}>
          <form onSubmit={onCreate} className="flex flex-col gap-3">
            <Field label={t("lore.type")}>
              <select name="type" defaultValue={defaultType} className={inputClass}>
                <optgroup label={t("lore.title")}>
                  {worldTemplates.map((template) => (
                    <option key={template} value={template}>
                      {t(`lore.categories.${template}`)}
                    </option>
                  ))}
                </optgroup>
                <optgroup label={t("lore.catalogsTitle")}>
                  {catalogTemplates.map((template) => (
                    <option key={template} value={template}>
                      {t(`lore.categories.${template}`)}
                    </option>
                  ))}
                </optgroup>
              </select>
            </Field>
            <SlugTitleFields fields={slugFields} />
            {error && <p className="text-sm text-radish">{error}</p>}
            <button type="submit" className="rounded-md bg-primary px-4 py-2 text-sm text-background hover:bg-accent">
              {t("lore.create")}
            </button>
          </form>
        </Dialog>
      )}

      {list.length === 0 && <p className="mt-8 text-muted">{t("lore.empty")}</p>}

      {/* The tag filter narrows every category at once (client-side —
       * the page already holds the full world-perimeter list). */}
      {(list.length > 0 || tagFilter.length > 0) && (
        <div className="mt-4">
          <label className="flex items-center gap-2 text-sm text-muted">
            {t("search.filterTag")}
            <select
              value={tagFilter}
              onChange={(event) => setTagFilter(event.target.value)}
              className="cursor-pointer rounded-md border border-border bg-surface px-2 py-1 text-ink"
            >
              <option value="">{t("search.allTags")}</option>
              {(tags.data ?? []).map((entry) => (
                <option key={entry.tag} value={entry.tag}>
                  {entry.tag}
                  {entry.count > 0 ? ` (${entry.count})` : ""}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      {worldTemplates.map((type) => {
        const typeRecords = (byType.get(type) ?? []).filter(
          (record) => tagFilter.length === 0 || record.tags.includes(tagFilter),
        );
        if (typeRecords.length === 0) return null;
        const Icon = categoryIcons[type];
        const isCollapsed = !expanded.has(type);
        return (
          <section key={type} className="mt-6">
            <button
              type="button"
              aria-expanded={!isCollapsed}
              onClick={() =>
                setExpanded((current) => {
                  const next = new Set(current);
                  if (next.has(type)) next.delete(type);
                  else next.add(type);
                  return next;
                })
              }
              className="flex w-full items-center gap-2 rounded-md px-1 py-1 text-left transition-colors duration-200 hover:bg-surface"
            >
              {Icon && <Icon className="size-5 text-accent" aria-hidden />}
              <h2 className="font-display text-2xl font-semibold text-ink">
                {t(`lore.categories.${type}`)}
              </h2>
              <span className="text-sm text-muted">({typeRecords.length})</span>
              <span className="ml-auto text-sm text-muted">{isCollapsed ? "▸" : "▾"}</span>
            </button>
            {!isCollapsed && (
              <ul className="mt-2 flex flex-col gap-1">
                {typeRecords.map((record) => (
                  <li key={record.slug} className="flex items-baseline justify-between rounded-md border border-border bg-surface px-4 py-2">
                    <span className="text-ink">{record.title}</span>
                    <Link
                      to="/lore/$id"
                      params={{ id: record.id }}
                      className="text-sm text-accent hover:underline"
                    >
                      {t("lore.open")}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}

      <section className="mt-10 border-t border-border pt-6">
        <h2 className="font-display text-2xl font-semibold text-ink">
          {t("lore.catalogsTitle")}
        </h2>
        {catalogTemplates.map((type) => {
          const typeRecords = byType.get(type) ?? [];
          if (typeRecords.length === 0) return null;
          const Icon = catalogIcons[type];
          const isCollapsed = !expanded.has(type);
          return (
            <section key={type} className="mt-6">
              <button
                type="button"
                aria-expanded={!isCollapsed}
                onClick={() =>
                  setExpanded((current) => {
                    const next = new Set(current);
                    if (next.has(type)) next.delete(type);
                    else next.add(type);
                    return next;
                  })
                }
                className="flex w-full items-center gap-2 rounded-md px-1 py-1 text-left transition-colors duration-200 hover:bg-surface"
              >
                {Icon && <Icon className="size-5 text-accent" aria-hidden />}
                <h3 className="font-display text-xl font-semibold text-ink">
                  {t(`lore.categories.${type}`)}
                </h3>
                <span className="text-sm text-muted">({typeRecords.length})</span>
                <span className="ml-auto text-sm text-muted">{isCollapsed ? "▸" : "▾"}</span>
              </button>
              {!isCollapsed && (
                <ul className="mt-2 flex flex-col gap-1">
                  {typeRecords.map((record) => (
                    <li key={record.slug} className="flex items-baseline justify-between rounded-md border border-border bg-surface px-4 py-2">
                      <span className="text-ink">{record.title}</span>
                      <Link
                        to="/lore/$id"
                        params={{ id: record.id }}
                        className="text-sm text-accent hover:underline"
                      >
                        {t("lore.open")}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </section>
    </div>
  );
}
