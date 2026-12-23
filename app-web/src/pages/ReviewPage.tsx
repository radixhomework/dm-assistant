import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { reviewListOptions, type ReviewState } from "../api/review.js";
import { ReviewLists } from "../components/review-lists.js";
import { useReviewDecision } from "../components/use-review-decision.js";
import { useRequireAuth } from "./useRequireAuth.js";

const STATE_KEY = { pending: "review.state.pending", decided: "review.state.decided" } as const;

/** To review, or the history: two pressed states, one group. */
function StateSwitch(props: {
  readonly state: ReviewState;
  readonly onChange: (state: ReviewState) => void;
}) {
  const { t } = useTranslation();
  const button = (pressed: boolean) =>
    `rounded-md px-3 py-1 text-sm transition-colors duration-200 ${
      pressed ? "bg-primary text-background" : "text-ink hover:bg-surface"
    }`;
  return (
    <div role="group" aria-label={t("review.stateLabel")} className="flex gap-1">
      {(["pending", "decided"] as const).map((state) => (
        <button
          key={state}
          type="button"
          aria-pressed={props.state === state}
          onClick={() => props.onChange(state)}
          className={button(props.state === state)}
        >
          {t(STATE_KEY[state])}
        </button>
      ))}
    </div>
  );
}

/**
 * The review page (proposals-and-annotations capability): what a harness
 * proposed and flagged, for the DM to decide — item by item, from the
 * session. "To review" lists the proposals awaiting decision and the
 * unresolved annotations, the most recent first; "History" lists the
 * decided ones with their outcome. Nothing here writes a record directly,
 * creates an item, deletes one or acts on several: the three decisions
 * are the whole of it.
 */
export function ReviewPage() {
  const { t } = useTranslation();
  const { ready } = useRequireAuth();
  const [state, setState] = useState<ReviewState>("pending");
  const lists = useQuery({ ...reviewListOptions(state), enabled: ready });
  const decision = useReviewDecision();

  if (!ready) return null;

  const items = (lists.data?.proposals.length ?? 0) + (lists.data?.annotations.length ?? 0);
  let status: string;
  if (lists.isPending) {
    status = t("common.loading");
  } else if (lists.isError) {
    status = t("review.error");
  } else if (state === "decided") {
    status = items === 0 ? t("review.historyEmpty") : t("review.decided", { count: items });
  } else {
    status = items === 0 ? t("review.empty") : t("review.toReview", { count: items });
  }

  return (
    <div>
      <div className="sticky top-0 z-10 -mx-6 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border bg-background px-6 pb-3 pt-5">
        <h1 className="font-display text-4xl font-semibold text-ink">
          {t("review.title")}
        </h1>
        <StateSwitch
          state={state}
          onChange={(next) => {
            decision.clearOutcome();
            setState(next);
          }}
        />
      </div>

      <p className="mt-6 text-muted">
        <output aria-atomic="true">{status}</output>
        {lists.isError && (
          <>
            {" "}
            <button
              type="button"
              onClick={() => void lists.refetch()}
              className="text-ink underline decoration-accent underline-offset-2"
            >
              {t("common.retry")}
            </button>
          </>
        )}
      </p>

      {/* The outcome of a decision, announced as it lands. */}
      {decision.outcome !== null && (
        <p role="status" className="mt-2 text-ink">
          {decision.outcome}
        </p>
      )}

      {lists.isSuccess && <ReviewLists lists={lists.data} state={state} decision={decision} />}
    </div>
  );
}
