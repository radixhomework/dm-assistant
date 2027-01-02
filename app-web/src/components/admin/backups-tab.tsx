import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import type { BackupOutcome, ManualBackup } from "@dm/schemas";
import { ApiError } from "../../api/client.js";
import { deleteBackup, downloadBackup, fetchBackupState, startBackup } from "../../api/backups.js";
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

/** The last scheduled run: its date and outcome, then what it did or why it failed. */
function LastRun(props: {
  readonly outcome: BackupOutcome;
  readonly language: string | undefined;
}) {
  const { outcome, language } = props;
  const { t } = useTranslation();
  const failed = outcome.status === "failed";
  const work = [
    outcome.archiveBytes !== undefined &&
      t("admin.backups.archived", { size: formatBytes(outcome.archiveBytes, language) }),
    outcome.assetsArchived !== undefined && t("admin.backups.images", { count: outcome.assetsArchived }),
  ]
    .filter(Boolean)
    .join(" · ");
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
      {!failed && work !== "" && <p className="mt-2 text-sm text-muted">{work}</p>}
      {!failed && outcome.cleanupError !== undefined && (
        <p className="mt-2 max-w-prose text-sm text-radish">
          {t("admin.backups.cleanupFailed", { reason: outcome.cleanupError })}
        </p>
      )}
    </>
  );
}

/** The instant a backup's stamp names: `<YYYY><MM><DD>T<hh><mm><ss><ms>Z`, UTC. */
export function dateOfStamp(stamp: string): Date {
  const part = (from: number, to: number): string => stamp.slice(from, to);
  return new Date(
    `${part(0, 4)}-${part(4, 6)}-${part(6, 8)}T${part(9, 11)}:${part(11, 13)}:${part(13, 15)}.${part(15, 18)}Z`,
  );
}

const OUTLINE = "rounded-md border border-border px-3 py-1 text-sm transition-colors duration-200 hover:bg-surface";

/** One backup on demand: its date and size, its state, its reason when it failed, its actions. */
function OnDemandRow(props: {
  readonly backup: ManualBackup;
  readonly language: string | undefined;
  readonly onDelete: (stamp: string) => void;
}) {
  const { backup, language, onDelete } = props;
  const { t } = useTranslation();
  const stateLabel = t(`admin.backups.state.${backup.state}`);
  return (
    <li className="border-b border-border py-3">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <span className="text-sm tabular-nums text-ink">{formatDate(dateOfStamp(backup.stamp).toISOString(), language)}</span>
        <span className={`ml-auto text-sm ${backup.state === "failed" ? "text-radish" : "text-muted"}`}>
          {backup.size !== undefined && `${formatBytes(backup.size, language)} · `}
          {stateLabel}
        </span>
      </div>
      {backup.state === "failed" && backup.error !== undefined && (
        <p className="mt-2 max-w-prose text-sm text-radish">
          {t("admin.backups.failedReason", { reason: backup.error })}
        </p>
      )}
      {backup.state !== "running" && (
        <div className="mt-3 flex gap-2">
          {backup.state === "ready" && (
            <button
              type="button"
              onClick={() => downloadBackup(backup.stamp)}
              className={`${OUTLINE} text-ink`}
            >
              {t("admin.backups.download")}
            </button>
          )}
          <button
            type="button"
            onClick={() => onDelete(backup.stamp)}
            className={`${OUTLINE} border-radish text-radish`}
          >
            {t("admin.backups.delete")}
          </button>
        </div>
      )}
    </li>
  );
}

/** The message of the action that was refused, if one was: the last one asked. */
function refusalOf(
  start: { isError: boolean; error: unknown },
  remove: { isError: boolean; error: unknown },
  t: TFunction,
): string | null {
  if (start.isError) return refusalText(start.error, t);
  if (remove.isError) return refusalText(remove.error, t);
  return null;
}

/** The message of a refused action: its stable code when the catalogs know it. */
function refusalText(error: unknown, t: TFunction): string {
  const code = error instanceof ApiError ? error.code : undefined;
  const known = code !== undefined && code !== "" && t(`errors.${code}`) !== `errors.${code}`;
  return known ? t(`errors.${code}`) : t("admin.backups.actionFailed");
}

/**
 * The Backups tab (backups-and-restore, on-demand-backup): the scheduled
 * backup — whether it runs, the last run's date and outcome, the
 * schedule and the retention, read-only, the times being the operator's —
 * and the backups on demand: started here, listed with their state,
 * downloaded and deleted here.
 */
export function BackupsTab() {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const state = useQuery({
    queryKey: ["admin-backups"],
    queryFn: fetchBackupState,
    retry: false,
    // A backup under way is read again until it is over.
    refetchInterval: (query) =>
      query.state.data?.manual.some((backup) => backup.state === "running") ? 1_500 : false,
  });
  const refresh = (): Promise<void> => queryClient.invalidateQueries({ queryKey: ["admin-backups"] });

  const start = useMutation({ mutationFn: startBackup, onSuccess: refresh });
  const remove = useMutation({ mutationFn: deleteBackup, onSuccess: refresh });

  const startNow = (): void => {
    start.reset();
    remove.reset();
    start.mutate();
  };
  const deleteAsking = (stamp: string): void => {
    start.reset();
    remove.reset();
    if (window.confirm(t("admin.backups.deleteConfirm"))) remove.mutate(stamp);
  };

  const refusal = refusalOf(start, remove, t);
  const data = state.data;
  const aBackupRuns = data?.manual.some((backup) => backup.state === "running") ?? false;

  return (
    <section>
      <h2 className="font-display text-2xl font-semibold text-ink">
        {t("admin.backups.title")}
      </h2>
      {data === undefined ? (
        <p
          role={state.isError ? "alert" : undefined}
          className={`mt-6 text-sm ${state.isError ? "text-radish" : "text-muted"}`}
        >
          {t(state.isError ? "admin.backups.loadError" : "common.loading")}
        </p>
      ) : (
        <>
          <p className="mt-6 max-w-prose text-sm text-muted">
            {t(data.configured ? "admin.backups.configured" : "admin.backups.notConfigured")}
          </p>
          <dl className="mt-4 max-w-prose">
            <Row label={t("admin.backups.lastRun")}>
              {data.lastRun === null ? (
                <span className="italic text-muted">{t("admin.backups.neverRun")}</span>
              ) : (
                <LastRun outcome={data.lastRun} language={i18n.language} />
              )}
            </Row>
            {data.configured && (
              <>
                <Row label={t("admin.backups.schedule")}>
                  {t("admin.backups.scheduleValue", { expression: data.schedule })}
                </Row>
                <Row label={t("admin.backups.retention")}>
                  {data.keep === 0
                    ? t("admin.backups.keepAll")
                    : t("admin.backups.kept", { count: data.keep })}
                </Row>
              </>
            )}
          </dl>

          <section aria-labelledby="backups-on-demand" className="mt-8 max-w-prose">
            <h3 id="backups-on-demand" className="font-display text-xl font-semibold text-ink">
              {t("admin.backups.onDemandTitle")}
            </h3>
            <p className="mt-3 text-sm text-muted">{t("admin.backups.onDemandHelp")}</p>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={startNow}
                disabled={!data.configured || aBackupRuns || start.isPending}
                className="rounded-md bg-primary px-4 py-2 text-sm text-background transition-colors duration-200 hover:bg-accent disabled:opacity-50"
              >
                {t(aBackupRuns ? "admin.backups.running" : "admin.backups.start")}
              </button>
              <span className="text-sm text-muted">{t("admin.backups.startLimit")}</span>
            </div>
            {refusal !== null && (
              <p role="alert" className="mt-3 text-sm text-radish">
                {refusal}
              </p>
            )}
            {data.manual.length === 0 ? (
              <p className="mt-4 border-t border-border py-3 text-sm italic text-muted">
                {t("admin.backups.none")}
              </p>
            ) : (
              <ul className="mt-4 border-t border-border">
                {data.manual.map((backup) => (
                  <OnDemandRow
                    key={backup.stamp}
                    backup={backup}
                    language={i18n.language}
                    onDelete={deleteAsking}
                  />
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </section>
  );
}
