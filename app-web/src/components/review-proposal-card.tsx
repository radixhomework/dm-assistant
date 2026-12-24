import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import type { ReviewProposal } from "@dm/schemas";
import { formatDate } from "../i18n/format.js";
import { categoryLabelKey } from "../categories.js";
import { RecordTitleLink } from "./record-title-link.js";
import { ReviewActions } from "./review-actions.js";
import {
  ReviewValueCell,
  reviewFieldLabel,
  reviewValue,
  type ReviewValue,
} from "./review-value.js";
import type { ReviewDecision } from "./use-review-decision.js";

/** One line of the change: its label, the record's value, the proposed
 * one. The title and the tags are the record's own; a field reads the
 * way the record sheet reads it. */
/** A text control on the parchment ground: ink with an accent rule — the
 * accent alone does not reach the body contrast floor. */
const toggleClass = "text-ink underline decoration-accent underline-offset-2";

type ChangeRow = {
  readonly key: string;
  readonly label: string;
  readonly current: ReviewValue;
  readonly proposed: ReviewValue;
};

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** Every value the proposal sets — the title and the tags when it
 * carries them, then each field, in the proposal's order. A key the
 * record does not hold reads as an empty current value. */
function changeRows(proposal: ReviewProposal, t: TFunction): ChangeRow[] {
  const { content, current, record } = proposal;
  const translate = t as unknown as Translate;
  const rows: ChangeRow[] = [];
  if (content.title !== undefined) {
    rows.push({
      key: "title",
      label: t("common.fields.title"),
      current: { kind: "text", text: current.title },
      proposed: { kind: "text", text: content.title },
    });
  }
  if (content.tags !== undefined) {
    rows.push({
      key: "tags",
      label: t("review.tags"),
      current: { kind: "text", text: current.tags.join(", ") },
      proposed: { kind: "text", text: content.tags.join(", ") },
    });
  }
  for (const [key, value] of Object.entries(content.fields ?? {})) {
    rows.push({
      key,
      label: reviewFieldLabel(key, t),
      current: reviewValue(record.type, key, current.fields[key], translate),
      proposed: reviewValue(record.type, key, value, translate),
    });
  }
  return rows;
}

/**
 * A proposal as the DM reads it (proposals-and-annotations capability):
 * a change on a record — the record's current value beside the proposed
 * one, under the label the record sheet uses — then the justification,
 * the token it came through and its date. Every word here is harness
 * text: it renders as text, and a prose value through the sheet's
 * read-only renderer, never as markup. Each prose value opens on demand,
 * from its own row (one read-only editor each), so a list of proposals
 * stays light. A decided
 * proposal shows its outcome and who took it instead of the actions.
 */
export function ReviewProposalCard(props: {
  readonly proposal: ReviewProposal;
  /** The shared decisions: the item in flight, each item's refusal. */
  readonly decision: ReviewDecision;
  /** false on the record's own page: a record does not link to itself. */
  readonly linked?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const { proposal, decision } = props;
  const rows = changeRows(proposal, t);
  const isProse = (row: ChangeRow) =>
    row.proposed.kind === "prose" || row.current.kind === "prose";
  // The prose fields the DM opened, one by one.
  const [shown, setShown] = useState<ReadonlySet<string>>(new Set());
  const toggle = (key: string) =>
    setShown((keys) => {
      const next = new Set(keys);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const uid = useId();
  const date = (iso: string) => formatDate(iso, i18n.language);
  const busy = decision.pendingId !== null;
  const pending = decision.pendingId === proposal.id;
  const error = decision.errors[proposal.id];
  const title = proposal.record.title;
  const decided = proposal.status !== "proposed";

  return (
    <li className="border-b border-border py-4">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="font-display text-xl font-semibold text-ink">
          {props.linked === false ? (
            title
          ) : (
            <RecordTitleLink id={proposal.record.id} title={title} />
          )}
        </span>
        <span className="text-sm text-muted">
          {t(categoryLabelKey(proposal.record.type))}
        </span>
        <span className="ml-auto text-sm text-muted">
          {t("review.proposedOn", { date: date(proposal.createdAt) })}
          {" · "}
          {t("review.via", {
            token: proposal.token?.name ?? t("review.tokenDeleted"),
          })}
        </span>
      </div>

      <table className="mt-2 w-full border-collapse text-left text-sm">
        <thead>
          <tr className="text-muted">
            <th scope="col" className="sr-only">{t("review.changeColumn")}</th>
            <th scope="col" className="w-2/5 py-1 pr-4 font-normal">
              {t("review.current")}
            </th>
            <th scope="col" className="w-2/5 py-1 font-normal">
              {t("review.proposed")}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const prose = isProse(row);
            const open = shown.has(row.key);
            const id = prose && open ? `${uid}-${row.key}` : undefined;
            return (
              <tr key={row.key} className="border-t border-border">
                <th scope="row" className="py-2 pr-4 align-top font-normal text-muted">
                  {row.label}
                  {/* The toggle sits in the row it opens: one prose field,
                   one decision to show it. */}
                  {prose && (
                    <>
                      {" "}
                      <button
                        type="button"
                        aria-expanded={open}
                        aria-controls={id}
                        onClick={() => toggle(row.key)}
                        className={toggleClass}
                      >
                        {t(open ? "review.hideChange" : "review.showChange")}
                      </button>
                    </>
                  )}
                </th>
                {prose && !open ? (
                  <td colSpan={2} className="py-2 text-muted italic">
                    {t("review.proseHidden")}
                  </td>
                ) : (
                  <>
                    <td className="py-2 pr-4 align-top text-muted">
                      <ReviewValueCell
                        value={row.current}
                        emptyLabel={t("review.emptyValue")}
                      />
                    </td>
                    <td className="py-2 align-top text-ink">
                      <div id={id}>
                        <ReviewValueCell
                          value={row.proposed}
                          emptyLabel={t("review.emptyValue")}
                        />
                      </div>
                    </td>
                  </>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>

      <p className="mt-3 max-w-prose text-sm">
        <span className="font-medium text-ink">{t("review.justification")}</span>{" "}
        <span className="text-muted">{proposal.justification}</span>
      </p>

      {decided && proposal.decidedAt !== null && (
        <p className="mt-2 text-sm text-muted">
          {t(proposal.decidedBy ? "review.decidedBy" : "review.decidedOn", {
            outcome: t(`review.outcome.${proposal.status}`),
            date: date(proposal.decidedAt),
            name: proposal.decidedBy?.displayName ?? "",
          })}
        </p>
      )}

      {error !== undefined && (
        <p role="alert" className="mt-2 text-sm text-radish">
          {error}
        </p>
      )}

      {!decided && (
        <ReviewActions
          kind="proposal"
          title={title}
          disabled={busy}
          pending={pending}
          onAccept={() =>
            void decision.decide({
              kind: "accept",
              id: proposal.id,
              recordId: proposal.record.id,
            })
          }
          onReject={() =>
            void decision.decide({ kind: "reject", id: proposal.id, recordId: proposal.record.id })
          }
        />
      )}
    </li>
  );
}
