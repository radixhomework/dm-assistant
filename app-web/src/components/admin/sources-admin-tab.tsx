import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError } from "../../api/client.js";
import {
  createSource,
  fetchSources,
  updateSource,
  type SourceView,
} from "../../api/sources.js";
import { Dialog } from "../dialog.js";
import { Field, inputClass } from "../form.js";

/**
 * The Sources tab (srd-catalog-import): the management surface of the
 * provenance registry — create, rename, credit line, disable/enable.
 * The built-in Internal source is listed for visibility but carries no
 * management action (immutable, non-disableable). Short tasks run in
 * the shared Dialog mechanism, like the record-creation forms.
 */
export function SourcesAdminTab() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<SourceView | null>(null);
  const [name, setName] = useState("");
  const [attribution, setAttribution] = useState("");
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const sources = useQuery({
    queryKey: ["sources"],
    queryFn: fetchSources,
  });

  function translateError(code: string | undefined, fallback: string): string {
    if (code) return t(`errors.${code}`, { defaultValue: fallback });
    return fallback;
  }

  function invalidate(): Promise<void> {
    return queryClient.invalidateQueries({ queryKey: ["sources"] }).then(() => undefined);
  }

  async function runAction(action: () => Promise<unknown>, successMessage: string): Promise<boolean> {
    setBusy(true);
    setError(null);
    setReport(null);
    try {
      await action();
      setReport(successMessage);
      await invalidate();
      return true;
    } catch (actionError) {
      const code = actionError instanceof ApiError ? actionError.code : undefined;
      setError(translateError(code, actionError instanceof Error ? actionError.message : String(actionError)));
      return false;
    } finally {
      setBusy(false);
    }
  }

  function openCreate(): void {
    setName("");
    setAttribution("");
    setEditing(null);
    setCreating(true);
  }

  function openEdit(source: SourceView): void {
    setName(source.name);
    setAttribution(source.attribution ?? "");
    setCreating(false);
    setEditing(source);
  }

  function closeDialogs(): void {
    setCreating(false);
    setEditing(null);
    setError(null);
  }

  const dialogOpen = creating || editing !== null;

  return (
    <section>
      <div className="flex items-baseline justify-between">
        <h2 className="font-display text-2xl font-semibold text-ink">
          {t("admin.sources.title")}
        </h2>
        <button
          type="button"
          onClick={openCreate}
          className="rounded-md bg-primary px-4 py-2 text-sm text-background hover:bg-accent"
        >
          {t("admin.sources.create")}
        </button>
      </div>
      <p className="mt-1 max-w-2xl text-sm text-muted">{t("admin.sources.hint")}</p>
      {report && <p className="mt-3 text-sm text-primary">{report}</p>}
      {error && !dialogOpen && <p className="mt-3 text-sm text-radish">{error}</p>}

      <ul className="mt-4 flex flex-col gap-1">
        {(sources.data ?? []).map((source) => (
          <li
            key={source.id}
            className="flex flex-wrap items-baseline justify-between gap-2 rounded-md border border-border bg-surface px-4 py-2"
          >
            <span>
              <span className="text-ink">
                {source.internal ? t("admin.sources.internal") : source.name}
              </span>
              {source.disabled && (
                <span className="text-sm text-radish"> · {t("admin.sources.disabled")}</span>
              )}
              {source.attribution && (
                <span className="block text-sm text-muted">{source.attribution}</span>
              )}
            </span>
            {!source.internal && (
              <span className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => openEdit(source)}
                  className="rounded-md border border-border px-3 py-1 text-sm text-ink hover:bg-background disabled:opacity-50"
                >
                  {t("admin.sources.edit")}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void runAction(
                      () => updateSource(source.id, { disabled: !source.disabled }),
                      source.disabled
                        ? t("admin.sources.enabledReport", { name: source.name })
                        : t("admin.sources.disabledReport", { name: source.name }),
                    )
                  }
                  className="rounded-md border border-border px-3 py-1 text-sm text-muted hover:bg-background disabled:opacity-50"
                >
                  {source.disabled ? t("admin.sources.enable") : t("admin.sources.disable")}
                </button>
              </span>
            )}
          </li>
        ))}
      </ul>

      {dialogOpen && (
        <Dialog
          title={creating ? t("admin.sources.createTitle") : t("admin.sources.editTitle")}
          onClose={closeDialogs}
        >
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const action = creating
                ? () => createSource({
                    name: name.trim(),
                    ...(attribution.trim() !== "" ? { attribution: attribution.trim() } : {}),
                  })
                : () =>
                    updateSource(editing!.id, {
                      ...(name.trim() !== editing!.name ? { name: name.trim() } : {}),
                      attribution: attribution.trim() === "" ? null : attribution.trim(),
                    });
              void runAction(action, t("admin.sources.savedReport")).then((saved) => {
                if (saved) closeDialogs();
              });
            }}
            className="flex flex-col gap-3"
          >
            <Field label={t("admin.sources.nameField")}>
              <input
                value={name}
                onChange={(event) => setName(event.target.value)}
                required
                minLength={1}
                maxLength={120}
                className={inputClass}
              />
            </Field>
            <Field label={t("admin.import.sourceAttribution")}>
              <input
                value={attribution}
                onChange={(event) => setAttribution(event.target.value)}
                className={inputClass}
              />
              <p className="text-xs text-muted">{t("admin.import.sourceAttributionHint")}</p>
            </Field>
            {error && <p className="text-sm text-radish">{error}</p>}
            <button
              type="submit"
              disabled={busy}
              className="self-start rounded-md bg-primary px-4 py-2 text-sm text-background hover:bg-accent disabled:opacity-50"
            >
              {creating ? t("admin.import.sourceCreate") : t("admin.sources.save")}
            </button>
          </form>
        </Dialog>
      )}
    </section>
  );
}
