import { useTranslation } from "react-i18next";
import type { ReviewAnnotation } from "@dm/schemas";
import { formatDate } from "../i18n/format.js";
import { categoryLabelKey } from "../categories.js";
import { RecordTitleLink } from "./record-title-link.js";
import { ReviewActions } from "./review-actions.js";
import type { ReviewDecision } from "./use-review-decision.js";

/**
 * An annotation as the DM reads it (proposals-and-annotations
 * capability): the record it flags, its message as plain text — harness
 * text, never markup — the token it came through and its date. A
 * resolved annotation shows its outcome and who resolved it instead of
 * the action.
 */
export function ReviewAnnotationRow(props: {
  readonly annotation: ReviewAnnotation;
  /** The shared decisions: the item in flight, each item's refusal. */
  readonly decision: ReviewDecision;
  /** false on the record's own page: a record does not link to itself. */
  readonly linked?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const { annotation, decision } = props;
  const date = (iso: string) => formatDate(iso, i18n.language);
  const busy = decision.pendingId !== null;
  const pending = decision.pendingId === annotation.id;
  const error = decision.errors[annotation.id];
  const title = annotation.record.title;
  const resolved = annotation.resolvedAt !== null;

  return (
    <li className="border-b border-border py-4">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="font-display text-xl font-semibold text-ink">
          {props.linked === false ? (
            title
          ) : (
            <RecordTitleLink id={annotation.record.id} title={title} />
          )}
        </span>
        <span className="text-sm text-muted">
          {t(categoryLabelKey(annotation.record.type))}
        </span>
        <span className="ml-auto text-sm text-muted">
          {t("review.annotatedOn", { date: date(annotation.createdAt) })}
          {" · "}
          {t("review.via", {
            token: annotation.token?.name ?? t("review.tokenDeleted"),
          })}
        </span>
      </div>

      <p className="mt-2 max-w-prose whitespace-pre-wrap text-ink">
        {annotation.message}
      </p>

      {resolved && (
        <p className="mt-2 text-sm text-muted">
          {t(annotation.resolvedBy ? "review.decidedBy" : "review.decidedOn", {
            outcome: t("review.outcome.resolved"),
            date: date(annotation.resolvedAt ?? annotation.createdAt),
            name: annotation.resolvedBy?.displayName ?? "",
          })}
        </p>
      )}

      {error !== undefined && (
        <p role="alert" className="mt-2 text-sm text-radish">
          {error}
        </p>
      )}

      {!resolved && (
        <ReviewActions
          kind="annotation"
          title={title}
          disabled={busy}
          pending={pending}
          onResolve={() =>
            void decision.decide({ kind: "resolve", id: annotation.id })
          }
        />
      )}
    </li>
  );
}
