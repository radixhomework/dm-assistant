import { Link } from "@tanstack/react-router";
import { useId } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  fetchAudit,
  type AssetAnomaly,
  type AuditSlot,
  type DeadLink,
  type OrphanRecord,
  type TemplateViolation,
} from "../api/audit.js";
import { categoryLabelKey } from "../categories.js";
import { RecordTitleLink } from "../components/record-title-link.js";
import { useRequireAuth } from "./useRequireAuth.js";

/**
 * The coherence audit (coherence-audit capability): the four checks'
 * findings plus the pending gap count — report-only, every fix is the
 * DM's edit (charter rule 7): no fix, resolve or delete control exists
 * here, the links lead to the records and the asset manager. The
 * report refetches on every mount (query-time scans, always fresh).
 */
export function AuditPage() {
  const { t } = useTranslation();
  const { ready } = useRequireAuth();
  const audit = useQuery({
    queryKey: ["audit"],
    queryFn: fetchAudit,
    enabled: ready,
    // Fresh by construction: the checks are computed at query time, so
    // a remount recomputes — no stale cache, matching the spec's
    // "reflects saves" behavior without invalidation plumbing.
    staleTime: 0,
    gcTime: 0,
  });

  if (!ready) return null;

  return (
    <div>
      <div className="sticky top-0 z-10 -mx-6 flex items-center justify-between gap-4 border-b border-border bg-background px-6 pb-3 pt-5">
        <h1 className="font-display text-4xl font-semibold text-ink">
          {t("audit.title")}
        </h1>
      </div>

      {audit.isPending && <p className="mt-6 text-muted">{t("common.loading")}</p>}
      {audit.isError && (
        <p className="mt-6 text-muted">
          {t("audit.error")}{" "}
          <button
            type="button"
            onClick={() => void audit.refetch()}
            className="text-accent underline"
          >
            {t("common.retry")}
          </button>
        </p>
      )}

      {audit.isSuccess && (
        <div className="mt-6 flex flex-col gap-8">
          <GapCountCard slot={audit.data.gaps} />
          <CheckCard
            title={t("audit.deadLinks.title")}
            description={t("audit.deadLinks.description")}
            slot={audit.data.deadLinks}
            renderEmpty={t("audit.deadLinks.empty")}
            renderItems={(slot) =>
              slot.links.map((link) => <DeadLinkRow key={`${link.id}:${link.targetSlug}`} link={link} />)
            }
          />
          <CheckCard
            title={t("audit.orphans.title")}
            description={t("audit.orphans.description")}
            slot={audit.data.orphans}
            renderEmpty={t("audit.orphans.empty")}
            renderItems={(slot) =>
              slot.records.map((record) => (
                <OrphanRow key={record.id} record={record} />
              ))
            }
          />
          <CheckCard
            title={t("audit.templateViolations.title")}
            description={t("audit.templateViolations.description")}
            slot={audit.data.templateViolations}
            renderEmpty={t("audit.templateViolations.empty")}
            renderItems={(slot) =>
              slot.violations.map((violation, index) => (
                <ViolationRow
                  key={`${violation.id}:${violation.fieldKey}:${index}`}
                  violation={violation}
                />
              ))
            }
          />
          <CheckCard
            title={t("audit.assetAnomalies.title")}
            description={t("audit.assetAnomalies.description")}
            slot={audit.data.assetAnomalies}
            // The findings carry no action: resolving one is the DM's
            // work in the image manager, which this link opens.
            linkTo={{ to: "/assets", label: t("audit.assetAnomalies.managerLink") }}
            renderEmpty={t("audit.assetAnomalies.empty")}
            renderItems={(slot) =>
              slot.anomalies.map((anomaly, index) => (
                <AssetAnomalyRow key={`${anomaly.kind}:${index}`} anomaly={anomaly} />
              ))
            }
          />
        </div>
      )}
    </div>
  );
}

/** One check's section: a titled card, its findings or its empty line,
 * and a labelled error state when the check could not run — never a
 * silent skip (one failing check must not hide the others). */
function CheckCard<T extends { readonly count: number }>(props: {
  readonly title: string;
  readonly description: string;
  readonly slot: AuditSlot<T>;
  readonly renderEmpty: string;
  readonly renderItems: (slot: T) => React.ReactNode;
  /** Navigation the card offers next to its findings — report-only. */
  readonly linkTo?: { readonly to: "/assets"; readonly label: string };
}) {
  const { t } = useTranslation();
  // One id per card: four cards sharing a hard-coded id would make
  // every section answer to the same heading.
  const headingId = useId();
  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId} className="font-display text-2xl font-semibold text-ink">
        {props.title}
        {props.slot.ok && props.slot.count > 0 && (
          <span className="ml-2 text-base text-muted tabular-nums">
            ({props.slot.count})
          </span>
        )}
      </h2>
      <p className="mt-1 text-sm text-muted">
        {props.description}{" "}
        {props.linkTo && (
          <Link to={props.linkTo.to} className="text-accent underline">
            {props.linkTo.label}
          </Link>
        )}
      </p>

      {!props.slot.ok && (
        <p className="mt-2 text-sm text-muted">
          {/* An errored check is announced as it appears: the output
           * element carries the status role on every device. */}
          <output aria-atomic="true">
            {t("audit.checkFailed", { error: props.slot.error })}
          </output>
        </p>
      )}
      {props.slot.ok &&
        (props.slot.count === 0 ? (
          <p className="mt-2 text-muted">{props.renderEmpty}</p>
        ) : (
          <ul className="mt-2">{props.renderItems(props.slot)}</ul>
        ))}
    </section>
  );
}

/** The pending `[TO BE SPECIFIED]` count with its link to the gap
 * inventory page — the listing itself stays there. */
function GapCountCard(props: { readonly slot: AuditSlot<{ pendingCount: number }> }) {
  const { t } = useTranslation();
  if (!props.slot.ok) {
    return (
      <section>
        <h2 className="font-display text-2xl font-semibold text-ink">
          {t("gaps.title")}
        </h2>
        <p className="mt-2 text-sm text-muted">
          <output aria-atomic="true">
            {t("audit.checkFailed", { error: props.slot.error })}
          </output>
        </p>
      </section>
    );
  }
  return (
    <section>
      <h2 className="font-display text-2xl font-semibold text-ink">
        {t("gaps.title")}
      </h2>
      <p className="mt-2 text-muted">
        {t("gaps.count", { count: props.slot.pendingCount })}{" "}
        <Link to="/gaps" className="text-accent underline">
          {t("audit.gapsLink")}
        </Link>
      </p>
    </section>
  );
}

function DeadLinkRow(props: { readonly link: DeadLink }) {
  const { t } = useTranslation();
  return (
    <li className="border-b border-border py-3">
      <div className="flex items-baseline gap-2">
        <RecordTitleLink id={props.link.id} title={props.link.title} />
        <span className="text-sm text-muted">
          {t(categoryLabelKey(props.link.type))}
        </span>
        <span className="ml-auto text-sm text-muted">
          → <span className="text-ink">@{props.link.targetSlug}</span>
        </span>
      </div>
    </li>
  );
}

function OrphanRow(props: { readonly record: OrphanRecord }) {
  const { t } = useTranslation();
  return (
    <li className="border-b border-border py-3">
      <div className="flex items-baseline gap-2">
        <RecordTitleLink id={props.record.id} title={props.record.title} />
        <span className="text-sm text-muted">
          {t(categoryLabelKey(props.record.type))}
        </span>
      </div>
    </li>
  );
}

function ViolationRow(props: { readonly violation: TemplateViolation }) {
  const { t } = useTranslation();
  return (
    <li className="border-b border-border py-3">
      <div className="flex items-baseline gap-2">
        <RecordTitleLink id={props.violation.id} title={props.violation.title} />
        <span className="text-sm text-muted">
          {t(categoryLabelKey(props.violation.type))}
        </span>
        <span className="ml-auto text-sm text-muted">
          {props.violation.reason === "unknown_template" ? (
            <span>
              {t("audit.templateViolations.unknownTemplate", {
                type: props.violation.type,
              })}
            </span>
          ) : (
            <span>
              <span className="text-ink">
                {props.violation.fieldKey.length > 0
                  ? t(`fields.${props.violation.fieldKey}`)
                  : ""}
              </span>{" "}
              — {t(`audit.templateViolations.reason.${props.violation.reason}`)}
            </span>
          )}
        </span>
      </div>
    </li>
  );
}

function AssetAnomalyRow(props: { readonly anomaly: AssetAnomaly }) {
  const { t } = useTranslation();
  return (
    <li className="border-b border-border py-3 text-sm">
      {props.anomaly.kind === "object_without_row" ? (
        <span className="text-muted">
          {t("audit.assetAnomalies.objectWithoutRow", { key: props.anomaly.key })}
        </span>
      ) : (
        <span className="text-muted">
          {t("audit.assetAnomalies.rowWithoutObject", {
            fileName: props.anomaly.fileName,
            side: t(`audit.assetAnomalies.side.${props.anomaly.side}`),
          })}
        </span>
      )}
    </li>
  );
}
