import type { TFunction } from "i18next";
import { ProseEditor } from "../editor/prose-editor.js";
import { classifyField } from "./field-classify.js";
import { templateSchemaOf } from "@dm/schemas";

/** What a review row shows of a value: text, or prose to render on
 * demand through the sheet's read-only renderer. */
export type ReviewValue =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "prose"; readonly markdown: string };

type Translate = (key: string, options?: Record<string, unknown>) => string;

function textOf(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  // What reads empty (an empty string, an empty object or array, null) shows
  // as its JSON instead: a proposal that adds such a part is a change, and
  // must not read like the value that lacks it.
  const shown = (part: unknown): string => textOf(part) || JSON.stringify(part) || "undefined";
  if (Array.isArray(value)) return value.map(shown).join(", ");
  // A structured value keeps its keys: beside a proposed value, the
  // DM must see which property changes — `{ strength: 10 }` against
  // `{ dexterity: 10 }` would otherwise both read "10". The keys stay as
  // stored, like the field keys of a refusal.
  const text = Object.entries(value as Record<string, unknown>)
    .map(([key, part]) => `${key}: ${shown(part)}`)
    .join(" — ");
  return text || JSON.stringify(value);
}

function templateShape(type: string): Record<string, unknown> {
  const template = templateSchemaOf(type);
  return template
    ? (template.fields as unknown as { shape: Record<string, unknown> }).shape
    : {};
}

/**
 * How the record sheet would read a field value, for the review's
 * side-by-side: a prose field is markdown (rendered through the read-only
 * editor, under the editor schema — harness text never becomes markup of
 * our own), an enum reads its translated label, everything else reads as
 * plain text. An empty value reads as "" and the caller shows the empty
 * marker.
 */
export function reviewValue(
  type: string,
  fieldKey: string,
  value: unknown,
  translate: Translate,
): ReviewValue {
  if (value === undefined || value === null || value === "") {
    return { kind: "text", text: "" };
  }
  // A key the template does not declare (a proposal may set one; the
  // accept refuses it) reads as plain text, as stored.
  const field = templateShape(type)[fieldKey];
  if (field === undefined) return { kind: "text", text: textOf(value) };
  const kind = classifyField(fieldKey, field);
  if (kind === "prose") return { kind: "prose", markdown: String(value) };
  if (kind === "enum") {
    const raw = String(value);
    return {
      kind: "text",
      text: translate(`enums.${fieldKey}.${raw}`, {
        defaultValue: raw.replaceAll("_", " "),
      }),
    };
  }
  return { kind: "text", text: textOf(value) };
}

/** The label the record sheet gives a field key (`fields.*`); a key no
 * catalog knows reads as stored, as the audit shows it. */
export function reviewFieldLabel(fieldKey: string, t: TFunction): string {
  return t(`fields.${fieldKey}`, { defaultValue: fieldKey });
}

/** One review cell: an empty marker, text, or a read-only prose render. */
export function ReviewValueCell(props: {
  readonly value: ReviewValue;
  readonly emptyLabel: string;
}) {
  if (props.value.kind === "prose") {
    return <ProseEditor markdown={props.value.markdown} readonly frame={false} />;
  }
  if (props.value.text.length === 0) {
    return <span className="text-muted italic">{props.emptyLabel}</span>;
  }
  return <>{props.value.text}</>;
}
