import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError } from "../../api/client.js";
import {
  confirmRefPurge,
  createExternalRef,
  createExternalSource,
  deleteExternalRef,
  fetchExternalRefs,
  fetchExternalSources,
  fetchRefPurgePreview,
  importExternalRefs,
  updateExternalRef,
  updateExternalSource,
  type ExternalRefView,
  type ExternalSourceView,
  type RefImportReport,
  type RefPurgeReport,
} from "../../api/external-refs.js";
import { resolveUrlTemplate } from "@dm/schemas";
import { Dialog } from "../dialog.js";
import { Field, inputClass } from "../form.js";
import { groupRefEntries } from "../ref-grouping.js";

/**
 * The External references tab (external-references spec): the
 * management surface of the deep-link catalogue — sources (create,
 * edit, disable, optional `{name}` URL template) and entries (create
 * with template prefill, edit, delete, bulk JSON import with report).
 * Links only, never content (GOVERNANCE §4).
 */

export function ExternalReferencesTab() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();

  const sources = useQuery({
    queryKey: ["external-sources"],
    queryFn: fetchExternalSources,
  });
  const entries = useQuery({
    queryKey: ["external-refs"],
    queryFn: () => fetchExternalRefs(),
  });

  const [busy, setBusy] = useState(false);
  // Two error slots. A dialog states its own failures inside itself;
  // the page states its own — and the failure of a dialog already left.
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const [report, setReport] = useState<string | null>(null);
  const [importReport, setImportReport] = useState<RefImportReport | null>(null);
  // The report names the source the import landed in: a disabled one
  // keeps its entries out of every list.
  const [importReportOf, setImportReportOf] = useState<ExternalSourceView | null>(null);
  // One number per dialog opening. A save that completes late must close
  // the dialog that submitted it, never a draft opened meanwhile.
  const dialogSession = useRef(0);

  // Source dialogs.
  const [creatingSource, setCreatingSource] = useState(false);
  const [editingSource, setEditingSource] = useState<ExternalSourceView | null>(null);
  const [sourceName, setSourceName] = useState("");
  const [sourceTemplate, setSourceTemplate] = useState("");

  // Entry dialogs — the URL prefills from the chosen source's template.
  const [creatingEntry, setCreatingEntry] = useState(false);
  const [editingEntry, setEditingEntry] = useState<ExternalRefView | null>(null);
  const [entrySourceId, setEntrySourceId] = useState("");
  const [entryKind, setEntryKind] = useState("");
  const [entryName, setEntryName] = useState("");
  const [entryUrl, setEntryUrl] = useState("");
  const [entryUrlTouched, setEntryUrlTouched] = useState(false);
  const [deletingEntry, setDeletingEntry] = useState<ExternalRefView | null>(null);

  // Bulk import.
  const [importSourceId, setImportSourceId] = useState("");
  const [importFile, setImportFile] = useState<File | null>(null);

  // Source-scoped purge (mirrors the catalog purge). The preview keeps
  // the id of the source that requested it, and a response only lands
  // while that source is still the picked one: the picker may change
  // while the request is in flight, and one source's entries must never
  // show under another source's name.
  const [purgeSourceId, setPurgeSourceId] = useState("");
  const purgePicker = useRef("");
  const [purgePreview, setPurgePreview] = useState<{
    sourceId: string;
    items: ExternalRefView[];
  } | null>(null);
  const [purgeAccepted, setPurgeAccepted] = useState<Set<string>>(new Set());
  const [purgeResult, setPurgeResult] = useState<RefPurgeReport | null>(null);

  function translateError(code: string | undefined, fallback: string): string {
    if (code) return t(`errors.${code}`, { defaultValue: fallback });
    return fallback;
  }

  /** The message of a failed action: its translated stable code when
   * the API sent one, the raw message otherwise. */
  function messageOf(failure: unknown): string {
    const code = failure instanceof ApiError ? failure.code : undefined;
    return translateError(
      code,
      failure instanceof Error ? failure.message : String(failure),
    );
  }

  function invalidate(): Promise<void> {
    return queryClient
      .invalidateQueries({ queryKey: ["external-sources"] })
      .then(() => queryClient.invalidateQueries({ queryKey: ["external-refs"] }))
      .then(() => undefined);
  }

  /**
   * Runs one action. A dialog passes its session number: its failure
   * is then stated inside it only while it is still the dialog that
   * submitted — a draft opened meanwhile must not inherit the error.
   */
  async function runAction(
    action: () => Promise<unknown>,
    successMessage?: string,
    session?: number,
  ): Promise<boolean> {
    setBusy(true);
    setPageError(null);
    if (session !== undefined) setDialogError(null);
    setReport(null);
    try {
      await action();
      if (successMessage) setReport(successMessage);
      await invalidate();
      return true;
    } catch (actionError) {
      const message = messageOf(actionError);
      if (session !== undefined && isCurrentDialog(session)) {
        setDialogError(message);
      } else {
        setPageError(message);
      }
      return false;
    } finally {
      setBusy(false);
    }
  }

  function openCreateSource(): void {
    setSourceName("");
    setSourceTemplate("");
    setEditingSource(null);
    setCreatingSource(true);
    dialogSession.current += 1;
  }

  function openEditSource(source: ExternalSourceView): void {
    setSourceName(source.name);
    setSourceTemplate(source.urlTemplate ?? "");
    setCreatingSource(false);
    setEditingSource(source);
    dialogSession.current += 1;
  }

  /** Closing a dialog ends its session: a save still pending has no
   * dialog left to state a failure in, so the failure is the page's. */
  function closeSourceDialogs(): void {
    setCreatingSource(false);
    setEditingSource(null);
    setDialogError(null);
    dialogSession.current += 1;
  }

  function openCreateEntry(): void {
    // The default is the first enabled source: a disabled source is not
    // among the picker's options and must never be submitted silently.
    setEntrySourceId(enabledSources[0]?.id ?? "");
    setEntryKind("");
    setEntryName("");
    setEntryUrl("");
    setEntryUrlTouched(false);
    setEditingEntry(null);
    setCreatingEntry(true);
    dialogSession.current += 1;
  }

  function openEditEntry(entry: ExternalRefView): void {
    setEntrySourceId(entry.sourceId);
    setEntryKind(entry.kind);
    setEntryName(entry.name);
    setEntryUrl(entry.url);
    setEntryUrlTouched(true);
    setCreatingEntry(false);
    setEditingEntry(entry);
    dialogSession.current += 1;
  }

  function closeEntryDialogs(): void {
    setCreatingEntry(false);
    setEditingEntry(null);
    setDialogError(null);
    dialogSession.current += 1;
  }

  /** The template prefill: verbatim `{name}` substitution, kept only
   * while the URL field is untouched (the DM adjusts the result to the
   * site's exact slug). Without a template or a name there is nothing
   * to prefill from: the generated URL clears, so it never carries
   * another source's link. */
  function prefillUrl(sourceId: string, name: string): void {
    const template = (sources.data ?? []).find((source) => source.id === sourceId)
      ?.urlTemplate;
    if (!template || !name.trim()) {
      setEntryUrl("");
      return;
    }
    setEntryUrl(resolveUrlTemplate(template, name));
  }

  /** A source's label in a picker. Importing into or purging a disabled
   * source is allowed — staging an import, retiring its entries — but
   * its entries stay out of every list: the picker says so. */
  function sourceLabel(source: ExternalSourceView): string {
    return source.enabled
      ? source.name
      : t("admin.externalRefs.disabledOption", { name: source.name });
  }

  /** True while the dialog that submitted is still the open one. */
  function isCurrentDialog(session: number): boolean {
    return dialogSession.current === session;
  }

  function closeDeleteDialog(): void {
    setDeletingEntry(null);
    setDialogError(null);
    dialogSession.current += 1;
  }

  /** Opens the deletion confirmation: a dialog of its own, with its
   * own session. */
  function openDeleteDialog(entry: ExternalRefView): void {
    setDeletingEntry(entry);
    dialogSession.current += 1;
  }

  /** Drops the purge preview and its selection. */
  function resetPurgePreview(): void {
    setPurgePreview(null);
    setPurgeAccepted(new Set());
  }

  /** Deletes the accepted entries. The prompt and the request both
   * name the source the preview belongs to, never whatever the picker
   * shows by the time the administrator confirms. */
  async function onPurgeConfirm(): Promise<void> {
    if (!purgePreview || purgeAccepted.size === 0) return;
    const { sourceId } = purgePreview;
    const source = (sources.data ?? []).find((candidate) => candidate.id === sourceId);
    const accepted = purgeAccepted.size;
    if (!confirm(t("admin.externalRefs.purgeDeleteConfirm", {
      count: accepted,
      source: source?.name ?? "",
    }))) {
      return;
    }
    setBusy(true);
    setPageError(null);
    try {
      // The report lists what the server removed, not what was ticked.
      const result = await confirmRefPurge(sourceId, [...purgeAccepted]);
      setPurgeResult(result);
      resetPurgePreview();
      await invalidate();
    } catch (purgeError) {
      setPageError(messageOf(purgeError));
    } finally {
      setBusy(false);
    }
  }

  const sourceDialogOpen = creatingSource || editingSource !== null;
  const entryDialogOpen = creatingEntry || editingEntry !== null;

  const groups = useMemo(
    () => groupRefEntries(entries.data ?? []),
    [entries.data],
  );
  const enabledSources = (sources.data ?? []).filter((source) => source.enabled);
  const hasDisabledSource = (sources.data ?? []).some((source) => !source.enabled);

  return (
    <section>
      <h2 className="font-display text-2xl font-semibold text-ink">
        {t("admin.externalRefs.title")}
      </h2>
      <p className="mt-1 max-w-2xl text-sm text-muted">{t("admin.externalRefs.hint")}</p>
      {report && <p className="mt-3 text-sm text-primary">{report}</p>}
      {pageError && <p className="mt-3 text-sm text-radish">{pageError}</p>}

      {/* Sources registry. */}
      <div className="mt-5 flex items-baseline justify-between">
        <h3 className="font-display text-lg text-ink">
          {t("admin.externalRefs.sourcesTitle")}
        </h3>
        <button
          type="button"
          onClick={openCreateSource}
          className="rounded-md bg-primary px-4 py-2 text-sm text-background hover:bg-accent"
        >
          {t("admin.externalRefs.createSource")}
        </button>
      </div>
      {sources.isPending && (
        <p className="mt-3 text-sm text-muted">{t("common.loading")}</p>
      )}
      {sources.isError && !sources.data && (
        <ReadError message={t("admin.externalRefs.sourcesLoadError")} onRetry={() => void sources.refetch()} />
      )}
      {sources.data && (
        <ul className="mt-2 flex flex-col gap-1">
          {(sources.data ?? []).map((source) => {
            // The report describes the state the patch brings, not the
            // one it replaces.
            const enabling = !source.enabled;
            return (
              <li
                key={source.id}
                className="flex flex-wrap items-baseline justify-between gap-2 rounded-md border border-border bg-surface px-4 py-2"
              >
                <span>
                  <span className="text-ink">{source.name}</span>
                  {!source.enabled && (
                    <span className="text-sm text-radish">
                      {" · "}
                      {t("admin.externalRefs.disabled")}
                    </span>
                  )}
                  {source.urlTemplate && (
                    <span className="block text-sm text-muted">{source.urlTemplate}</span>
                  )}
                </span>
                <span className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => openEditSource(source)}
                    className="rounded-md border border-border px-3 py-1 text-sm text-ink hover:bg-background disabled:opacity-50"
                  >
                    {t("admin.externalRefs.editSource")}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runAction(
                        () => updateExternalSource(source.id, { enabled: enabling }),
                        enabling
                          ? t("admin.externalRefs.enabledReport", { name: source.name })
                          : t("admin.externalRefs.disabledReport", { name: source.name }),
                      )
                    }
                    className="rounded-md border border-border px-3 py-1 text-sm text-muted hover:bg-background disabled:opacity-50"
                  >
                    {enabling
                      ? t("admin.externalRefs.enable")
                      : t("admin.externalRefs.disable")}
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {/* Entries catalogue, grouped by source then kind. */}
      <div className="mt-8 flex items-baseline justify-between">
        <h3 className="font-display text-lg text-ink">
          {t("admin.externalRefs.entriesTitle")}
        </h3>
        <button
          type="button"
          onClick={openCreateEntry}
          className="rounded-md bg-primary px-4 py-2 text-sm text-background hover:bg-accent"
        >
          {t("admin.externalRefs.createEntry")}
        </button>
      </div>
      {hasDisabledSource && (
        <p className="mt-2 text-sm text-muted">
          {t("admin.externalRefs.hiddenDisabledEntries")}
        </p>
      )}
      {entries.isPending && (
        <p className="mt-3 text-sm text-muted">{t("common.loading")}</p>
      )}
      {entries.isError && !entries.data && (
        <ReadError message={t("admin.externalRefs.entriesLoadError")} onRetry={() => void entries.refetch()} />
      )}
      {entries.data && groups.length === 0 && (
        <p className="mt-3 text-muted">{t("admin.externalRefs.emptyEntries")}</p>
      )}
      {entries.data &&
        groups.map((group) => (
          // Collapsible per source (DM feedback 2026-11-29): a big
          // import renders as one closed row per source, not a wall of
          // entries. Closed by default.
          <details
            key={group.sourceName}
            className="mt-4 rounded-md border border-border bg-surface"
          >
            <summary className="cursor-pointer px-4 py-2 font-display text-base text-ink">
              {group.sourceName}
              <span className="ml-2 text-sm font-normal text-muted">
                {group.kinds.reduce((count, kind) => count + kind.entries.length, 0)}
              </span>
            </summary>
            <div className="border-t border-border px-4 py-2">
              {group.kinds.map((kind) => (
                <div key={kind.kind} className="mt-2">
                  <p className="text-sm text-muted">{kind.kind}</p>
                  <ul className="mt-1 flex flex-col gap-1">
                    {kind.entries.map((entry) => (
                      <li
                        key={entry.id}
                        className="flex flex-wrap items-baseline justify-between gap-2 rounded-md border border-border bg-surface px-4 py-2"
                      >
                        <span>
                          <a
                            href={entry.url}
                            target="_blank"
                            rel="noopener"
                            className="text-accent hover:underline"
                          >
                            {entry.name}
                          </a>
                        </span>
                        <span className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => openEditEntry(entry)}
                            className="rounded-md border border-border px-3 py-1 text-sm text-ink hover:bg-background disabled:opacity-50"
                          >
                            {t("admin.externalRefs.editEntry")}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => openDeleteDialog(entry)}
                            className="rounded-md border border-border px-3 py-1 text-sm text-radish hover:bg-background disabled:opacity-50"
                          >
                            {t("admin.externalRefs.deleteEntry")}
                          </button>
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </details>
        ))}

      {/* Bulk import (human action, charter rule 6). */}
      <h3 className="mt-8 font-display text-lg text-ink">
        {t("admin.externalRefs.importTitle")}
      </h3>
      <p className="mt-1 max-w-2xl text-sm text-muted">
        {t("admin.externalRefs.importHint")}
      </p>
      <form
        className="mt-3 flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (!importSourceId || !importFile) return;
          const target = (sources.data ?? []).find((source) => source.id === importSourceId);
          setBusy(true);
          setPageError(null);
          setImportReport(null);
          void importExternalRefs(importSourceId, importFile)
            .then((result) => {
              setImportReport(result);
              setImportReportOf(target ?? null);
              return invalidate();
            })
            .catch((importError: unknown) => {
              setPageError(messageOf(importError));
            })
            .finally(() => setBusy(false));
        }}
      >
        <Field label={t("admin.externalRefs.importSource")}>
          {/* Locked while a file is being sent: a report must land
           * beside the file and the source that produced it. */}
          <select
            value={importSourceId}
            disabled={busy}
            onChange={(event) => setImportSourceId(event.target.value)}
            className={inputClass}
          >
            <option value="">—</option>
            {(sources.data ?? []).map((source) => (
              <option key={source.id} value={source.id}>
                {sourceLabel(source)}
              </option>
            ))}
          </select>
        </Field>
        <label
          className={
            busy
              ? "inline-flex cursor-not-allowed items-center rounded-md border border-border px-3 py-1.5 text-sm text-ink opacity-50"
              : "inline-flex cursor-pointer items-center rounded-md border border-border px-3 py-1.5 text-sm text-ink transition-colors duration-200 hover:bg-background focus-within:outline focus-within:outline-2 focus-within:outline-accent"
          }
        >
          <input
            type="file"
            disabled={busy}
            accept="application/json,.json"
            onChange={(event) => {
              setImportFile(event.target.files?.[0] ?? null);
              setImportReport(null);
            }}
            className="sr-only"
            aria-label={t("admin.import.chooseFile")}
          />
          {importFile
            ? t("admin.import.chooseAnotherFile")
            : t("admin.import.chooseFile")}
        </label>
        <button
          type="submit"
          disabled={busy || importSourceId === "" || importFile === null}
          className="rounded-md bg-primary px-4 py-2 text-sm text-background hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
        >
          {t("admin.externalRefs.importRun")}
        </button>
      </form>
      {importReport && (
        <div className="mt-3 rounded-md border border-border bg-surface p-3 text-sm">
          <p className="text-primary">
            {t("admin.externalRefs.importReportCreated", {
              count: importReport.created.length,
            })}
            {importReport.created.length > 0 &&
              ` — ${importReport.created.map((entry) => entry.name).join(", ")}`}
          </p>
          <p>
            {t("admin.externalRefs.importReportUpdated", {
              count: importReport.updated.length,
            })}
            {importReport.updated.length > 0 &&
              ` — ${importReport.updated.map((entry) => entry.name).join(", ")}`}
          </p>
          <p className={importReport.skipped.length > 0 ? "text-radish" : undefined}>
            {t("admin.externalRefs.importReportSkipped", {
              count: importReport.skipped.length,
            })}
            {importReport.skipped.length > 0 &&
              ` — ${importReport.skipped
                .map((skip) => `${skip.name} (${t("admin.externalRefs.skipInvalid")})`)
                .join(", ")}`}
          </p>
          {importReportOf?.enabled === false && (
            <p className="mt-2 text-radish">
              {t("admin.externalRefs.importIntoDisabled", { name: importReportOf.name })}
            </p>
          )}
        </div>
      )}

      {/* Source-scoped purge (mirrors the catalog purge): preview the
       * source's entries, select, confirm — one statement, a report
       * built from what the server removed. Disabled sources stay
       * pickable here: retiring their entries is the point. */}
      <h3 className="mt-8 font-display text-lg text-ink">
        {t("admin.externalRefs.purgeTitle")}
      </h3>
      <p className="mt-1 max-w-2xl text-sm text-muted">
        {t("admin.externalRefs.purgeHint")}
      </p>
      <form
        className="mt-3 flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (purgeSourceId === "") return;
          const requested = purgeSourceId;
          setBusy(true);
          setPageError(null);
          setPurgeResult(null);
          void fetchRefPurgePreview(requested)
            .then((items) => {
              // A late answer for a source left meanwhile is dropped.
              if (purgePicker.current !== requested) return;
              setPurgePreview({ sourceId: requested, items });
              setPurgeAccepted(new Set(items.map((item) => item.id)));
            })
            .catch((purgeError: unknown) => {
              setPageError(messageOf(purgeError));
            })
            .finally(() => setBusy(false));
        }}
      >
        <Field label={t("admin.externalRefs.purgeSource")}>
          <select
            value={purgeSourceId}
            onChange={(event) => {
              purgePicker.current = event.target.value;
              setPurgeSourceId(event.target.value);
              resetPurgePreview();
            }}
            className={inputClass}
          >
            <option value="">—</option>
            {(sources.data ?? []).map((source) => (
              <option key={source.id} value={source.id}>
                {sourceLabel(source)}
              </option>
            ))}
          </select>
        </Field>
        <button
          type="submit"
          disabled={busy || purgeSourceId === ""}
          className="rounded-md border border-border px-4 py-2 text-sm text-ink hover:bg-background disabled:cursor-not-allowed disabled:opacity-50"
        >
          {t("admin.externalRefs.purgeList")}
        </button>
      </form>
      {purgePreview?.items.length === 0 && (
        <p className="mt-3 text-sm text-muted">{t("admin.externalRefs.purgeEmpty")}</p>
      )}
      {purgePreview && purgePreview.items.length > 0 && (
        <div className="mt-3 rounded-md border border-border bg-surface p-3">
          <label className="flex items-center gap-2 text-sm text-ink">
            <input
              type="checkbox"
              checked={purgePreview.items.every((item) => purgeAccepted.has(item.id))}
              onChange={() =>
                setPurgeAccepted((current) => {
                  const all = purgePreview.items.map((item) => item.id);
                  return all.every((id) => current.has(id))
                    ? new Set<string>()
                    : new Set(all);
                })
              }
            />
            {t("admin.externalRefs.purgeSelectAll")}
          </label>
          <ul className="mt-2 max-h-72 overflow-y-auto">
            {purgePreview.items.map((item) => (
              <li key={item.id} className="flex items-center gap-2 py-0.5 text-sm">
                <input
                  type="checkbox"
                  aria-label={item.name}
                  checked={purgeAccepted.has(item.id)}
                  onChange={() =>
                    setPurgeAccepted((current) => {
                      const next = new Set(current);
                      if (next.has(item.id)) next.delete(item.id);
                      else next.add(item.id);
                      return next;
                    })
                  }
                />
                <span className="text-muted">{item.kind}</span>
                <span className="text-ink">{item.name}</span>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex items-center gap-3">
            <button
              type="button"
              disabled={busy || purgeAccepted.size === 0}
              onClick={() => void onPurgeConfirm()}
              className="rounded-md bg-radish px-4 py-2 text-sm text-background hover:opacity-90 disabled:opacity-50"
            >
              {t("admin.externalRefs.purgeConfirm")}
            </button>
          </div>
        </div>
      )}
      {purgeResult && (
        <p className="mt-3 text-sm text-primary">
          {t("admin.externalRefs.purgeReport", { deleted: purgeResult.deleted })}
          {purgeResult.removed.length > 0 && (
            <>
              {" "}
              {t("admin.externalRefs.purgeRemoved", {
                list: purgeResult.removed
                  .map((entry) => `${entry.kind} / ${entry.name}`)
                  .join(", "),
              })}
            </>
          )}
        </p>
      )}

      {/* Source dialog. */}
      {sourceDialogOpen && (
        <Dialog
          title={
            creatingSource
              ? t("admin.externalRefs.createSource")
              : t("admin.externalRefs.editSource")
          }
          onClose={closeSourceDialogs}
        >
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const template = sourceTemplate.trim();
              const session = dialogSession.current;
              const action = creatingSource
                ? () =>
                    createExternalSource({
                      name: sourceName.trim(),
                      ...(template !== "" ? { urlTemplate: template } : {}),
                    })
                : () =>
                    updateExternalSource(editingSource!.id, {
                      name: sourceName.trim(),
                      urlTemplate: template === "" ? null : template,
                    });
              void runAction(action, t("admin.externalRefs.savedReport"), session).then(
                (saved) => {
                  // Closes the dialog that submitted only: a draft
                  // opened meanwhile keeps its own session.
                  if (saved && isCurrentDialog(session)) closeSourceDialogs();
                },
              );
            }}
            className="flex flex-col gap-3"
          >
            <Field label={t("admin.externalRefs.sourceName")}>
              <input
                value={sourceName}
                onChange={(event) => setSourceName(event.target.value)}
                required
                minLength={1}
                maxLength={120}
                className={inputClass}
              />
            </Field>
            <Field label={t("admin.externalRefs.urlTemplate")}>
              <input
                value={sourceTemplate}
                onChange={(event) => setSourceTemplate(event.target.value)}
                placeholder="https://aidedd.org/dnd/monstres.php?cle={name}"
                className={inputClass}
              />
              <p className="text-xs text-muted">
                {t("admin.externalRefs.urlTemplateHint")}
              </p>
            </Field>
            {dialogError && <p className="text-sm text-radish">{dialogError}</p>}
            <button
              type="submit"
              disabled={busy}
              className="self-start rounded-md bg-primary px-4 py-2 text-sm text-background hover:bg-accent disabled:opacity-50"
            >
              {t("admin.sources.save")}
            </button>
          </form>
        </Dialog>
      )}

      {/* Entry dialog — the URL prefills from the chosen source's
       * template while the field is untouched. */}
      {entryDialogOpen && (
        <Dialog
          title={
            creatingEntry
              ? t("admin.externalRefs.createEntry")
              : t("admin.externalRefs.editEntry")
          }
          onClose={closeEntryDialogs}
        >
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const session = dialogSession.current;
              const action = creatingEntry
                ? () =>
                    createExternalRef({
                      sourceId: entrySourceId,
                      kind: entryKind,
                      name: entryName,
                      url: entryUrl.trim(),
                    })
                : () =>
                    updateExternalRef(editingEntry!.id, {
                      kind: entryKind,
                      name: entryName,
                      url: entryUrl.trim(),
                    });
              void runAction(action, t("admin.externalRefs.savedReport"), session).then(
                (saved) => {
                  if (saved && isCurrentDialog(session)) closeEntryDialogs();
                },
              );
            }}
            className="flex flex-col gap-3"
          >
            <Field label={t("admin.externalRefs.entrySource")}>
              <select
                value={entrySourceId}
                disabled={editingEntry !== null}
                required={creatingEntry}
                onChange={(event) => {
                  setEntrySourceId(event.target.value);
                  if (!entryUrlTouched) prefillUrl(event.target.value, entryName);
                }}
                className={inputClass}
              >
                <option value="">—</option>
                {enabledSources.map((source) => (
                  <option key={source.id} value={source.id}>
                    {source.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t("admin.externalRefs.entryKind")}>
              <input
                value={entryKind}
                onChange={(event) => setEntryKind(event.target.value)}
                required
                maxLength={80}
                className={inputClass}
              />
            </Field>
            <Field label={t("admin.externalRefs.entryName")}>
              <input
                value={entryName}
                onChange={(event) => {
                  setEntryName(event.target.value);
                  if (!entryUrlTouched) prefillUrl(entrySourceId, event.target.value);
                }}
                required
                maxLength={200}
                className={inputClass}
              />
            </Field>
            <Field label={t("admin.externalRefs.entryUrl")}>
              <input
                value={entryUrl}
                onChange={(event) => {
                  setEntryUrl(event.target.value);
                  setEntryUrlTouched(true);
                }}
                required
                maxLength={1000}
                className={inputClass}
              />
              <p className="text-xs text-muted">{t("admin.externalRefs.urlPrefillHint")}</p>
            </Field>
            {dialogError && <p className="text-sm text-radish">{dialogError}</p>}
            <button
              type="submit"
              disabled={busy}
              className="self-start rounded-md bg-primary px-4 py-2 text-sm text-background hover:bg-accent disabled:opacity-50"
            >
              {t("admin.sources.save")}
            </button>
          </form>
        </Dialog>
      )}

      {/* Delete confirmation. A failed deletion keeps the dialog open
       * and states the reason inside it: the page hides errors while a
       * dialog is open. */}
      {deletingEntry && (
        <Dialog
          title={t("admin.externalRefs.deleteEntry")}
          onClose={closeDeleteDialog}
        >
          <p className="text-sm text-ink">
            {t("admin.externalRefs.deleteConfirm", {
              name: deletingEntry.name,
              kind: deletingEntry.kind,
            })}
          </p>
          {dialogError && <p className="mt-2 text-sm text-radish">{dialogError}</p>}
          <div className="mt-4 flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                void runAction(
                  () => deleteExternalRef(deletingEntry.id),
                  t("admin.externalRefs.deletedReport"),
                  dialogSession.current,
                ).then((deleted) => {
                  if (deleted) closeDeleteDialog();
                });
              }}
              className="rounded-md bg-radish px-4 py-2 text-sm text-background hover:opacity-90 disabled:opacity-50"
            >
              {t("admin.externalRefs.deleteEntry")}
            </button>
            <button
              type="button"
              onClick={closeDeleteDialog}
              className="rounded-md border border-border px-4 py-2 text-sm text-muted hover:bg-background"
            >
              {t("common.cancel")}
            </button>
          </div>
        </Dialog>
      )}
    </section>
  );
}

/** A read that failed is not an empty list: say so, and offer a retry. */
function ReadError(props: { readonly message: string; readonly onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <p role="alert" className="mt-3 text-sm text-radish">
      {props.message}{" "}
      <button type="button" onClick={props.onRetry} className="text-accent underline">
        {t("common.retry")}
      </button>
    </p>
  );
}
