import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ProseEditor } from "../editor/prose-editor.js";
import { ImageViewer } from "./image-viewer.js";
import { TitleLinks } from "./record-sheet.js";
import type { Entity } from "../types.js";

/**
 * The shared building blocks of the bespoke reading sheets (records-
 * editor 9.x): every sheet composes the same pieces — the illustration
 * banner, label/value chips, labeled reference groups, and headed
 * frameless prose sections. Extracted once so the sheets stay declarative
 * and the Sonar duplication gate stays quiet.
 */

/**
 * The record's illustration as a banner, when it has one: the asset's
 * thumbnail, activatable to the scaled viewer with the original bytes
 * (record-asset-references capability). An asset path shows its
 * thumbnail; any other value (a legacy external URL of a pre-gateway
 * record) renders as a plain image, as before.
 */
export function IllustrationBanner(props: { readonly record: Entity; readonly src?: string }) {
  const [viewing, setViewing] = useState(false);
  const [failed, setFailed] = useState(false);
  // Set when the thumbnail failure closes an open viewer: the fallback
  // paragraph then takes the focus.
  const [focusFallback, setFocusFallback] = useState(false);
  const fallbackRef = useRef<HTMLParagraphElement>(null);
  // A new illustration resets the failure: the banner is usable again.
  useEffect(() => setFailed(false), [props.src]);
  // The viewer returns the focus to its trigger on close, but the
  // trigger left with the failed thumbnail: the fallback paragraph
  // catches it instead. A failure with no viewer open moves nothing.
  useEffect(() => {
    if (!focusFallback) return;
    fallbackRef.current?.focus();
    setFocusFallback(false);
  }, [focusFallback]);
  if (props.src === undefined || props.src === "") return null;
  const isAsset = /^\/api\/assets\/[0-9a-f-]{36}$/.test(props.src);
  const inert = isAsset && failed;

  // The failed thumbnail shows its alternative text only and opens no
  // viewer (record-asset-references requirement). The paragraph is the
  // stable focus target when the trigger the viewer captured is gone
  // (PR review of 2026-12-07).
  if (inert) {
    return (
      <p
        ref={fallbackRef}
        tabIndex={-1}
        className="mb-4 rounded-md border border-border bg-surface px-3 py-2 text-sm text-muted focus:outline-none"
      >
        {props.record.title}
      </p>
    );
  }

  const onThumbnailError = (): void => {
    // A thumbnail that fails while the viewer is open closes the
    // viewer with its trigger; left open in the state, the next
    // illustration would reopen it without a click (PR review of
    // 2026-12-10).
    setFocusFallback(viewing);
    setFailed(true);
    setViewing(false);
  };

  if (isAsset) {
    return (
      <>
        <button
          type="button"
          onClick={() => setViewing(true)}
          className="mb-4 block w-full overflow-hidden rounded-md border border-border"
          aria-label={props.record.title}
        >
          <img
            src={`${props.src}/thumbnail`}
            alt={props.record.title}
            onError={onThumbnailError}
            className="max-h-64 w-full object-cover"
          />
        </button>
        {viewing && (
          <ImageViewer
            src={props.src}
            alt={props.record.title}
            onClose={() => setViewing(false)}
          />
        )}
      </>
    );
  }

  // A legacy external URL of a pre-gateway record renders as a plain
  // image, as before.
  return (
    <img
      src={props.src}
      alt={props.record.title}
      className="mb-4 max-h-64 w-full rounded-md border border-border object-cover"
    />
  );
}

/** A row of label/value chips (population, rarity, dates…). */
export function SheetChips(props: {
  readonly chips: Array<{ readonly label: string; readonly value: string }>;
}) {
  if (props.chips.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {props.chips.map((chip) => (
        <span
          key={chip.label}
          className="rounded-md border border-border bg-background px-2 py-1 text-sm"
        >
          <span className="text-muted">{chip.label} </span>
          <span className="text-ink">{chip.value}</span>
        </span>
      ))}
    </div>
  );
}

/** One labeled group of record links (one <dl> entry). */
function ReferenceGroup(props: { readonly label: string; readonly targets: Array<{ id: string; slug: string; title: string }> }) {
  return (
    <div className="record-read-field">
      <dt>{props.label}</dt>
      <dd>
        <TitleLinks targets={props.targets} />
      </dd>
    </div>
  );
}

/**
 * The labeled reference groups whose field carries at least one target,
 * rendered in declaration order — structural groups (origin, capital…)
 * and associative groups share this shape.
 */
export function ReferenceGroups(props: {
  readonly groups: Array<readonly [string, string]>;
  readonly references: Record<string, Array<{ id: string; slug: string; title: string }>>;
  readonly className?: string;
}) {
  const { t } = useTranslation();
  const filled = props.groups.filter(
    ([key]) => (props.references[key] ?? []).length > 0,
  );
  if (filled.length === 0) return null;
  return (
    <dl className={`record-read-fields ${props.className ?? ""}`}>
      {filled.map(([key, labelKey]) => (
        <ReferenceGroup
          key={key}
          label={t(labelKey)}
          targets={props.references[key] ?? []}
        />
      ))}
    </dl>
  );
}

/** A headed, frameless prose section (the reading-sheet prose shape). */
export function ProseSection(props: {
  readonly labelKey: string;
  readonly markdown: string;
}) {
  const { t } = useTranslation();
  return (
    <section className="mt-8">
      <h2 className="font-display text-2xl text-ink">{t(props.labelKey)}</h2>
      <div className="mt-2">
        <ProseEditor markdown={props.markdown} readonly frame={false} />
      </div>
    </section>
  );
}

/** The headed, frameless prose sections of a sheet, in order, skipping
 * the empty ones. */
export function ProseSections(props: {
  readonly blocks: Array<readonly [string, string]>;
}) {
  return (
    <>
      {props.blocks
        .filter(([, markdown]) => markdown !== "")
        .map(([labelKey, markdown]) => (
          <ProseSection key={labelKey} labelKey={labelKey} markdown={markdown} />
        ))}
    </>
  );
}

/** Collects a group list only when at least one group is filled — the
 * guards the sheets repeat around their structural sections. */
export function hasFilledGroups(
  groups: Array<readonly [string, string]>,
  references: Record<string, Array<{ id: string; slug: string; title: string }>>,
): boolean {
  return groups.some(([key]) => (references[key] ?? []).length > 0);
}
