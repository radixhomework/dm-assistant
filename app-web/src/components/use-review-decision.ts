import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { refreshGapInventory } from "../api/gaps.js";
import { ApiError } from "../api/client.js";
import {
  acceptProposal,
  refreshReview,
  rejectProposal,
  resolveAnnotation,
} from "../api/review.js";
import { refusalMessage } from "./review-refusal.js";

/** One of the three decisions, on one item. A proposal carries `recordId`,
 * the record it would change: its reading view is refreshed when the
 * proposal is accepted — here, or wherever it was decided first. */
export type DecisionTarget =
  | { readonly kind: "accept"; readonly id: string; readonly recordId: string }
  | { readonly kind: "reject"; readonly id: string; readonly recordId: string }
  | { readonly kind: "resolve"; readonly id: string };

const STATUS_KEY = {
  accept: "review.statusAccepted",
  reject: "review.statusRejected",
  resolve: "review.statusResolved",
} as const;

/** The refusals of an item decided elsewhere (another tab, another DM). */
const DECIDED_ELSEWHERE = new Set([
  "proposal_already_decided",
  "annotation_already_resolved",
]);

/**
 * The decisions of the review (proposals-and-annotations capability),
 * shared by the review page and a record's review section — the house
 * pattern: an async handler, state for the item in flight and for each
 * item's refusal, then invalidation. One item is decided at a time and
 * no two decisions overlap. Accept asks a confirmation first: nothing
 * versions the record and an acceptance cannot be undone. Whatever the
 * outcome, the review lists and the header count are refreshed — a 409
 * means another tab decided first and the lists must show it.
 */
export function useReviewDecision(options: {
  /** Invalidated with the review keys after a decision — a record
   * section names its own query here. */
  readonly invalidate?: (client: ReturnType<typeof useQueryClient>) => void;
} = {}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [outcome, setOutcome] = useState<string | null>(null);
  // State alone lags a double click by a render: the ref closes it.
  const busyId = useRef<string | null>(null);

  async function decide(target: DecisionTarget): Promise<void> {
    if (busyId.current !== null) return;
    if (target.kind === "accept" && !confirm(t("review.acceptConfirm"))) return;
    busyId.current = target.id;
    setPendingId(target.id);
    setOutcome(null);
    setErrors((all) => {
      if (!(target.id in all)) return all;
      const { [target.id]: _dropped, ...rest } = all;
      return rest;
    });
    // The record a proposal's acceptance changed: this tab's, or another's —
    // a proposal refused as already decided may have been accepted there,
    // whichever decision this tab attempted.
    let appliedRecordId: string | null = null;
    let elsewhere = false;
    try {
      if (target.kind === "accept") {
        await acceptProposal(target.id);
        appliedRecordId = target.recordId;
      } else if (target.kind === "reject") {
        await rejectProposal(target.id);
      } else {
        await resolveAnnotation(target.id);
      }
      setOutcome(t(STATUS_KEY[target.kind]));
    } catch (error) {
      const code = error instanceof ApiError ? error.code : undefined;
      const message = refusalMessage(error, t);
      if (code !== undefined && DECIDED_ELSEWHERE.has(code)) {
        // The item is no longer pending: the refresh below takes it out
        // of the list, and a refusal stored on it would leave with it.
        // Announced on the page instead, where the DM still looks.
        setOutcome(message);
        elsewhere = true;
      } else {
        setErrors((all) => ({ ...all, [target.id]: message }));
      }
    } finally {
      busyId.current = null;
      setPendingId(null);
      refreshReview(client);
      if (target.kind !== "resolve" && (appliedRecordId !== null || elsewhere)) {
        appliedRecordId = target.recordId;
        // The same refreshes a manual save runs: the record, then what
        // its prose and tags feed — the gap count and the tag inventory.
        void client.invalidateQueries({ queryKey: ["record", appliedRecordId] });
        void client.invalidateQueries({ queryKey: ["tags"] });
        refreshGapInventory(client);
      }
      options.invalidate?.(client);
    }
  }

  /** Drops the announced outcome — a view change retires it. */
  function clearOutcome() {
    setOutcome(null);
  }

  return { pendingId, errors, outcome, decide, clearOutcome };
}

export type ReviewDecision = ReturnType<typeof useReviewDecision>;
