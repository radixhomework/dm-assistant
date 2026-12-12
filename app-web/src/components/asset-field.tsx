import { ImagePlus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { AssetManager, type PickedAsset } from "./assets-manager.js";

/**
 * The edit control of an asset-typed field (record-asset-references
 * capability): the current asset's thumbnail when one is set, a remove
 * action, and the asset manager to reuse an existing image or upload a
 * new one. Choosing replaces the field's draft value; the record
 * stores it on save.
 */
export function AssetField(props: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string | undefined) => void;
}) {
  const { t } = useTranslation();
  const [managing, setManaging] = useState(false);
  const hasValue = props.value !== "";

  function handlePick(picked: PickedAsset): void {
    setManaging(false);
    props.onChange(picked.path);
  }

  // No <label> wrapper (like ProseControl): a label associates with
  // the first labelable descendant — a button — and would steal its
  // accessible name and clicks.
  return (
    <div className="flex flex-col gap-1 text-sm">
      <span>{props.label}</span>
      <div className="flex items-start gap-3">
        {hasValue ? (
          <img
            // The id (last path segment) is re-encoded for the URL
            // attribute: a no-op on the uuid, and it clears the CodeQL
            // DOM-text taint (PR review of 2026-12-06).
            src={`/api/assets/${encodeURIComponent(props.value.split("/").pop() ?? "")}/thumbnail`}
            alt={props.label}
            className="h-20 w-28 rounded-md border border-border bg-surface object-cover"
          />
        ) : (
          <div className="flex h-20 w-28 items-center justify-center rounded-md border border-dashed border-border bg-surface text-muted">
            <ImagePlus className="size-6" aria-hidden />
          </div>
        )}
        <div className="flex flex-col gap-1">
          <button
            type="button"
            onClick={() => setManaging(true)}
            className="flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 text-sm text-ink transition-colors duration-200 hover:bg-surface"
          >
            <ImagePlus className="size-4" aria-hidden />
            {hasValue ? t("assets.field.replace") : t("assets.field.choose")}
          </button>
          {hasValue && (
            <button
              type="button"
              onClick={() => props.onChange(undefined)}
              className="self-start rounded-md px-2.5 py-1.5 text-sm text-radish transition-colors duration-200 hover:bg-surface"
            >
              {t("assets.field.remove")}
            </button>
          )}
        </div>
      </div>
      {managing && (
        <AssetManager onPick={handlePick} onClose={() => setManaging(false)} />
      )}
    </div>
  );
}
