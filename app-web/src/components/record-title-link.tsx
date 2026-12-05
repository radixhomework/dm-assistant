import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useRecordRoute } from "../urls.js";

/**
 * The unresolved-route title states, split out of the row ternary
 * (Sonar S3358). Shared by every navigation surface that points at a
 * record from a partial target (search rows, gap-inventory rows).
 */
function UnresolvedTitle(props: {
  readonly title: string;
  readonly isError: boolean;
  readonly isFetching: boolean;
  readonly refetch: () => Promise<unknown>;
}) {
  const { t } = useTranslation();
  if (props.isError && !props.isFetching) {
    return (
      <span className="font-display text-xl font-semibold text-ink">
        {props.title}{" "}
        <output>({t("common.error")})</output>{" "}
        <button
          type="button"
          onClick={() => void props.refetch()}
          aria-label={t("record.retryLink", { title: props.title })}
          className="text-accent underline"
        >
          {t("common.retry")}
        </button>
      </span>
    );
  }
  return (
    <span className="font-display text-xl font-semibold text-ink">
      {props.title} <output>({t("common.loading")})</output>
    </span>
  );
}

/** A record title as a link: the record's domain route resolves lazily
 * from its uuid — world records land at /lore/<uuid>, campaign records
 * in their hierarchy. Same affordance everywhere a list row names a
 * record (search results, gap inventory). */
export function RecordTitleLink(props: {
  readonly id: string;
  readonly title: string;
}) {
  const { route, isError, isFetching, refetch } = useRecordRoute({
    id: props.id,
  });
  if (route) {
    return (
      <Link
        to={route.to}
        params={route.params}
        className="font-display text-xl font-semibold text-ink hover:text-accent"
      >
        {props.title}
      </Link>
    );
  }
  return (
    <UnresolvedTitle
      title={props.title}
      isError={isError}
      isFetching={isFetching}
      refetch={refetch}
    />
  );
}
