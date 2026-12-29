import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { BackupOutcome } from "@dm/schemas";
import { downloadDatabase, fetchBackupState } from "../../api/backups.js";
import { formatBytes, formatDate } from "../../i18n/format.js";

/** One ruled row: a muted label at the left, its value beside it. */
function Row(props: { readonly label: string; readonly children: React.ReactNode }) {
  const { label, children } = props;
  return (
    <div className="flex flex-col gap-1 border-b border-border py-3 sm:flex-row sm:gap-6">
      <dt className="shrink-0 text-sm text-muted sm:w-36">{label}</dt>
      <dd className="text-sm text-ink">{children}</dd>
    </div>
  );
}

/** The last run: its date and outcome, then what it did or why it failed. */
function LastRun(props: {
  readonly outcome: BackupOutcome;
  readonly language: string | undefined;
}) {
  const { outcome, language } = props;
  const { t } = useTranslation();
  const failed = outcome.status === "failed";
  return (
    <>
      <p className={failed ? "text-radish" : undefined}>
        {formatDate(outcome.at, language)}
        {" · "}
        <span className={failed ? undefined : "text-muted"}>
          {t(failed ? "admin.backups.statusFailed" : "admin.backups.statusOk")}
        </span>
      </p>
      {failed && outcome.error !== undefined && (
        <p className="mt-2 max-w-prose text-sm text-radish">
          {t("admin.backups.failedReason", { reason: outcome.error })}
        </p>
      )}
      {!failed && (
        <p className="mt-2 text-sm text-muted">
          {[
            outcome.dbBytes !== undefined &&
              t("admin.backups.dumped", { size: formatBytes(outcome.dbBytes, language) }),
            outcome.assetsCopied !== undefined && t("admin.backups.mirrored", { count: outcome.assetsCopied }),
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      )}
      {!failed && outcome.cleanupError !== undefined && (
        <p className="mt-2 max-w-prose text-sm text-radish">
          {t("admin.backups.cleanupFailed", { reason: outcome.cleanupError })}
        </p>
      )}
    </>
  );
}

/**
 * The Backups tab (backups-and-restore capability): whether the scheduled
 * backup runs, the last run's date and outcome — and its reason when it
 * failed — and the manual download of a database dump. Read-only on the
 * schedule: the retention and the times are the operator's, in the
 * environment; the one control here saves a file.
 */
export function BackupsTab() {
  const { t, i18n } = useTranslation();
  const state = useQuery({
    queryKey: ["admin-backups"],
    queryFn: fetchBackupState,
    retry: false,
  });

  return (
    <section>
      <h2 className="font-display text-2xl font-semibold text-ink">
        {t("admin.backups.title")}
      </h2>
      {state.data === undefined ? (
        <p
          role={state.isError ? "alert" : undefined}
          className={`mt-6 text-sm ${state.isError ? "text-radish" : "text-muted"}`}
        >
          {t(state.isError ? "admin.backups.loadError" : "common.loading")}
        </p>
      ) : (
        <>
          <p className="mt-6 max-w-prose text-sm text-muted">
            {t(state.data.configured ? "admin.backups.configured" : "admin.backups.notConfigured")}
          </p>
          <dl className="mt-4 max-w-prose">
            <Row label={t("admin.backups.lastRun")}>
              {state.data.lastRun === null ? (
                <span className="italic text-muted">{t("admin.backups.neverRun")}</span>
              ) : (
                <LastRun outcome={state.data.lastRun} language={i18n.language} />
              )}
            </Row>
            {state.data.configured && (
              <>
                <Row label={t("admin.backups.schedule")}>
                  {t("admin.backups.scheduleValue", { expression: state.data.schedule })}
                </Row>
                <Row label={t("admin.backups.retention")}>
                  {state.data.keep === 0
                    ? t("admin.backups.keepAll")
                    : t("admin.backups.kept", { count: state.data.keep })}
                </Row>
              </>
            )}
          </dl>
          <div className="mt-6 max-w-prose">
            <button
              type="button"
              onClick={downloadDatabase}
              className="rounded-md bg-primary px-4 py-2 text-sm text-background transition-colors duration-200 hover:bg-accent"
            >
              {t("admin.backups.download")}
            </button>
            <p className="mt-3 text-sm text-muted">{t("admin.backups.downloadHelp")}</p>
            <p className="mt-1 text-sm text-muted">{t("admin.backups.downloadLimit")}</p>
          </div>
        </>
      )}
    </section>
  );
}
