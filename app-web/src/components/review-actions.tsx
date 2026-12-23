import { useTranslation } from "react-i18next";

const outlineAction =
  "rounded-md border border-border px-3 py-1 text-sm transition-colors duration-200 hover:bg-background disabled:opacity-50";
const filledAction =
  "rounded-md bg-primary px-3 py-1 text-sm text-background transition-colors duration-200 hover:bg-accent disabled:opacity-50";

/**
 * The decisions of one review item. The accessible name carries the
 * record's title: a list offers one Accept and one Reject per row, and
 * "Accept" alone would not say which. Everything is disabled while any
 * item is in flight — the DM decides item by item. Accept is the one
 * filled control of the review: it is the only decision that writes.
 */
export function ReviewActions(props: {
  readonly kind: "proposal" | "annotation";
  readonly title: string;
  readonly disabled: boolean;
  /** This item's own request is the one in flight. */
  readonly pending: boolean;
  readonly onAccept?: () => void;
  readonly onReject?: () => void;
  readonly onResolve?: () => void;
}) {
  const { t } = useTranslation();
  const { title } = props;
  return (
    <div className="mt-3 flex items-center gap-2">
      {props.onAccept && (
        <button
          type="button"
          disabled={props.disabled}
          aria-busy={props.pending || undefined}
          onClick={props.onAccept}
          aria-label={t("review.acceptOf", { title })}
          className={filledAction}
        >
          {t("review.accept")}
        </button>
      )}
      {props.onReject && (
        <button
          type="button"
          disabled={props.disabled}
          aria-busy={props.pending || undefined}
          onClick={props.onReject}
          aria-label={t("review.rejectOf", { title })}
          className={`${outlineAction} text-radish`}
        >
          {t("review.reject")}
        </button>
      )}
      {props.onResolve && (
        <button
          type="button"
          disabled={props.disabled}
          aria-busy={props.pending || undefined}
          onClick={props.onResolve}
          aria-label={t("review.resolveOf", { title })}
          className={`${outlineAction} text-primary`}
        >
          {t("review.resolve")}
        </button>
      )}
    </div>
  );
}
