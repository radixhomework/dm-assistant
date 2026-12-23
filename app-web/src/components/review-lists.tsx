import { useId } from "react";
import { useTranslation } from "react-i18next";
import type { ReviewLists } from "@dm/schemas";
import { ReviewProposalCard } from "./review-proposal-card.js";
import { ReviewAnnotationRow } from "./review-annotation-row.js";
import type { ReviewDecision } from "./use-review-decision.js";

/**
 * The two lists of the review, as the review page and a record's review
 * section both show them: the proposals, then the annotations. An empty
 * list says so rather than disappearing — the DM knows what a harness
 * did and did not create.
 */
export function ReviewLists(props: {
  readonly lists: ReviewLists;
  /** `decided` reads the history: outcomes, no actions. */
  readonly state: "pending" | "decided";
  readonly decision: ReviewDecision;
  /** false on the record's own page. */
  readonly linked?: boolean;
}) {
  const { t } = useTranslation();
  const proposalsId = useId();
  const annotationsId = useId();
  const { state } = props;
  return (
    <div className="mt-6 flex flex-col gap-8">
      <section aria-labelledby={proposalsId}>
        <h2
          id={proposalsId}
          className="font-display text-2xl font-semibold text-ink"
        >
          {t("review.proposals")}{" "}
          {props.lists.proposals.length > 0 && (
            <span className="ml-2 text-base text-muted tabular-nums">
              ({props.lists.proposals.length})
            </span>
          )}
        </h2>
        {props.lists.proposals.length === 0 ? (
          <p className="mt-2 text-muted">
            {t(state === "pending" ? "review.proposalsEmpty" : "review.proposalsDecidedEmpty")}
          </p>
        ) : (
          <ul className="mt-2">
            {props.lists.proposals.map((proposal) => (
              <ReviewProposalCard
                key={proposal.id}
                proposal={proposal}
                decision={props.decision}
                linked={props.linked}
              />
            ))}
          </ul>
        )}
      </section>
      <section aria-labelledby={annotationsId}>
        <h2
          id={annotationsId}
          className="font-display text-2xl font-semibold text-ink"
        >
          {t("review.annotations")}{" "}
          {props.lists.annotations.length > 0 && (
            <span className="ml-2 text-base text-muted tabular-nums">
              ({props.lists.annotations.length})
            </span>
          )}
        </h2>
        {props.lists.annotations.length === 0 ? (
          <p className="mt-2 text-muted">
            {t(state === "pending" ? "review.annotationsEmpty" : "review.annotationsDecidedEmpty")}
          </p>
        ) : (
          <ul className="mt-2">
            {props.lists.annotations.map((annotation) => (
              <ReviewAnnotationRow
                key={annotation.id}
                annotation={annotation}
                decision={props.decision}
                linked={props.linked}
              />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
