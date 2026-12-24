import { useId } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { ReviewAnnotation, ReviewProposal } from "@dm/schemas";
import { recordReviewOptions } from "../api/review.js";
import { ReviewAnnotationRow } from "./review-annotation-row.js";
import { ReviewProposalCard } from "./review-proposal-card.js";
import { useReviewDecision, type ReviewDecision } from "./use-review-decision.js";

/** The record's items of one state: the proposals, then the annotations,
 * with the cards of the review page — the record does not link to
 * itself here. */
function ReviewItems(props: {
  readonly proposals: ReviewProposal[];
  readonly annotations: ReviewAnnotation[];
  readonly decision: ReviewDecision;
}) {
  return (
    <ul className="mt-2">
      {props.proposals.map((proposal) => (
        <ReviewProposalCard
          key={proposal.id}
          proposal={proposal}
          decision={props.decision}
          linked={false}
        />
      ))}
      {props.annotations.map((annotation) => (
        <ReviewAnnotationRow
          key={annotation.id}
          annotation={annotation}
          decision={props.decision}
          linked={false}
        />
      ))}
    </ul>
  );
}

/** A failed review request, and the way out of it. The failure arrives
 * unasked — a refresh, not a click — so it is announced, politely. */
function Refusal(props: { readonly onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <p aria-live="polite" className="mt-2 text-radish">
      {t("review.error")}{" "}
      <button
        type="button"
        onClick={props.onRetry}
        className="text-ink underline decoration-accent underline-offset-2"
      >
        {t("common.retry")}
      </button>
    </p>
  );
}

/**
 * The review section of a record's reading view (proposals-and-
 * annotations capability): after the backlinks, the proposals awaiting
 * decision and the unresolved annotations attached to this record, with
 * the same information and actions as the review page, then the record's
 * decided items — the record section shows a record's complete trail.
 * A record that carries none shows no section. Self-contained: its own
 * query and its own decisions, which refresh the review and, on an
 * accept, the record. A request that fails after items were loaded keeps
 * them on the page and says the failure above them.
 */
export function RecordReviewSection(props: { readonly slug: string }) {
  const { t } = useTranslation();
  const headingId = useId();
  const lists = useQuery(recordReviewOptions(props.slug));
  const decision = useReviewDecision({
    // The section's own query: a decided item leaves the pending items
    // and joins the decided ones without a reload. The reference badges
    // follow too: they match the record's title, which an acceptance
    // may change. Each request still in flight is cancelled first: read
    // before the decision landed, its answer would be reused.
    invalidate: (client) => {
      for (const key of [["record-review", props.slug], ["external-refs", props.slug]]) {
        void client
          .cancelQueries({ queryKey: key })
          .then(() => client.invalidateQueries({ queryKey: key }));
      }
    },
  });

  // Nothing shown until the answer lands; a failed first request says so
  // rather than letting a record read as empty.
  if (lists.data === undefined) {
    if (!lists.isError) return null;
    return (
      <section className="mt-8 border-t border-border pt-6" aria-labelledby={headingId}>
        <h2 id={headingId} className="font-display text-2xl text-ink">
          {t("review.title")}
        </h2>
        <Refusal onRetry={() => void lists.refetch()} />
      </section>
    );
  }

  const { proposals, annotations } = lists.data;
  const awaitingProposals = proposals.filter((proposal) => proposal.status === "proposed");
  const awaitingAnnotations = annotations.filter((annotation) => annotation.resolvedAt === null);
  const decidedProposals = proposals.filter((proposal) => proposal.status !== "proposed");
  const decidedAnnotations = annotations.filter((annotation) => annotation.resolvedAt !== null);
  const awaiting = awaitingProposals.length + awaitingAnnotations.length;
  const decided = decidedProposals.length + decidedAnnotations.length;
  // A record without items shows no section — unless its refresh failed:
  // the loaded answer is then not known to hold.
  if (awaiting + decided === 0 && !lists.isError) return null;

  return (
    <section className="mt-8 border-t border-border pt-6" aria-labelledby={headingId}>
      <h2 id={headingId} className="font-display text-2xl text-ink">
        {t("review.title")}
      </h2>
      {/* The items already loaded stay, with the outcome of a decision
       * and what the DM opened; the failure is said above them. */}
      {lists.isError && <Refusal onRetry={() => void lists.refetch()} />}
      {/* The outcome of a decision, announced as it lands. */}
      {decision.outcome !== null && (
        <output aria-atomic="true" className="mt-2 block text-ink">
          {decision.outcome}
        </output>
      )}
      {awaiting > 0 && (
        <ReviewItems
          proposals={awaitingProposals}
          annotations={awaitingAnnotations}
          decision={decision}
        />
      )}
      {/* The decided items follow; they are their own group when items
       * still await above them. */}
      {decided > 0 && (
        <>
          {awaiting > 0 && (
            <h3 className="mt-6 font-display text-xl font-semibold text-ink">
              {t("review.state.decided")}
            </h3>
          )}
          <ReviewItems
            proposals={decidedProposals}
            annotations={decidedAnnotations}
            decision={decision}
          />
        </>
      )}
    </section>
  );
}
