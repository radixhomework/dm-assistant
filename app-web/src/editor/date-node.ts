import { InputRule, Node, mergeAttributes } from "@tiptap/core";
import { ReactNodeViewRenderer } from "@tiptap/react";
import type { MarkdownToken } from "@tiptap/core";
import type { CalendarSettings } from "@dm/schemas";
import { DateView } from "./date-view.js";

/**
 * The date a `/…` shortcut stands for: a dated one, or a year-less one
 * (`year: null`) carrying a month and a day.
 */
export type DateShortcut = {
  year: number | null;
  month: number | null;
  day: number | null;
};

/**
 * The date a `/…` shortcut stands for, by the shape of its parts (DM
 * issues #37 and #45), or null when it stands for none:
 * - three parts: year, month, day;
 * - two parts with a leading minus sign: year and month (a negative year
 *   cannot be a month);
 * - two parts without one: month and day without a year (DM issue #45) —
 *   the day of an annual festival, in any prose field;
 * - one part: a year.
 *
 * The month is bounded by the calendar definition's month count and the
 * day by its month's length (12 and 31 without a definition); year 0
 * never exists, and the Markdown tokenizer supports up to six year digits.
 */
export function parseDateShortcut(
  parts: { first: string; second?: string; third?: string },
  calendar: CalendarSettings | null,
): DateShortcut | null {
  const first = parts.first;
  const second = parts.second;
  const third = parts.third;
  const monthCount = calendar?.months.length ?? 12;
  const monthLength = (month: number) => calendar?.months[month - 1]?.days ?? 31;

  let date: DateShortcut;
  if (third !== undefined) {
    date = { year: Number(first), month: Number(second), day: Number(third) };
  } else if (first.startsWith("-")) {
    date = { year: Number(first), month: second === undefined ? null : Number(second), day: null };
  } else if (second !== undefined) {
    date = { year: null, month: Number(first), day: Number(second) };
  } else {
    date = { year: Number(first), month: null, day: null };
  }

  if (date.year !== null && (date.year === 0 || Math.abs(date.year) > 999_999)) return null;
  if (date.month !== null && (date.month < 1 || date.month > monthCount)) return null;
  if (date.day !== null) {
    const limit = date.month === null ? 31 : monthLength(date.month);
    if (date.day < 1 || date.day > limit) return null;
  }
  return date;
}

/**
 * Inline calendar date node (records-editor decision 7): an atom storing
 * {year, month?, day?} — signed years, no year 0 — or a year-less month
 * and day (`year` null, DM issue #45). Canonical inline markdown forms
 * `[[date:Y-M-D]]` (month and day optional) and `[[date:--M-D]]` (day
 * optional — the ISO 8601 reduced-precision form of a date without a
 * year), round-tripping byte-for-byte through the round-trip harness.
 * The React node view renders the localized form via the world calendar
 * definition (month names) when one exists, the canonical form otherwise.
 */
export const CalendarDateNode = Node.create({
  name: "calendarDate",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      year: { default: null },
      month: { default: null },
      day: { default: null },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-type="calendar-date"]' }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      "span",
      mergeAttributes(
        {
          "data-type": "calendar-date",
          "data-year": node.attrs.year,
          "data-month": node.attrs.month,
          "data-day": node.attrs.day,
          class: "date-node",
        },
        HTMLAttributes,
      ),
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(DateView);
  },

  addOptions() {
    return {
      /** The world calendar definition, read when the rule fires (it may
       * arrive after the editor mounts); null without one. */
      calendar: null as (() => CalendarSettings | null) | null,
    };
  },

  // Keyboard shortcut: typing a date as `/…` followed by a space inserts
  // the date node, by the shape of what was typed (parseDateShortcut):
  // `/year-month-day`, `/year-month` (a negative year), `/year`, and
  // `/month-day` without a year. The trailing space
  // terminates the pattern so it never fires mid-typing and is kept after
  // the node. A digit right before the slash (as in the fractions "1/2"
  // or "10/12") blocks the rule; an invalid date stays plain text. The
  // handler mutates state.tr — the machinery dispatches it once the typed
  // text is part of the transaction (dispatching through commands would
  // race the not-yet-applied typed text).
  addInputRules() {
    return [
      new InputRule({
        // Month and day groups take up to three digits so a day of a long
        // month (up to 400 days) can be typed; parseDateShortcut bounds
        // them by the calendar definition.
        find: /(?<!\d)\/(-?\d{1,6})(?:-(\d{1,3}))?(?:-(\d{1,3}))?\s$/,
        handler: ({ state, range, match }) => {
          const date = parseDateShortcut(
            { first: match[1], second: match[2], third: match[3] },
            this.options.calendar?.() ?? null,
          );
          if (date === null) {
            return;
          }
          const { tr } = state;
          const node = state.schema.nodes.calendarDate.create(date);
          const space = state.schema.text(" ");
          tr.replaceWith(range.from, range.to, [node, space]);
        },
      }),
    ];
  },

  markdownTokenName: "date",

  markdownTokenizer: {
    name: "date",
    level: "inline",
    start(src: string): number {
      const index = src.indexOf("[[date:");
      return index === -1 ? -1 : index;
    },
    tokenize(src: string): MarkdownToken | undefined {
      // The year-less form first: its leading `--` never matches the
      // dated year part, so `[[date:-120-07]]` stays the year −120.
      const yearless = /^\[\[date:--(\d{1,2})(?:-(\d{1,3}))?\]\]/.exec(src);
      if (yearless) {
        return {
          type: "date",
          raw: yearless[0],
          text: yearless[0],
          year: null,
          month: yearless[1] === undefined ? undefined : Number(yearless[1]),
          day: yearless[2] === undefined ? undefined : Number(yearless[2]),
        };
      }
      // A day may hold three digits: a month lasts up to 400 days.
      const match = /^\[\[date:(-?\d{1,6})(?:-(\d{1,2}))?(?:-(\d{1,3}))?\]\]/.exec(src);
      if (!match) return undefined;
      return {
        type: "date",
        raw: match[0],
        text: match[0],
        year: Number(match[1]),
        month: match[2] === undefined ? undefined : Number(match[2]),
        day: match[3] === undefined ? undefined : Number(match[3]),
      };
    },
  },

  parseMarkdown(token, helpers) {
    return helpers.createNode("calendarDate", {
      year: token.year,
      month: token.month ?? null,
      day: token.day ?? null,
    });
  },

  renderMarkdown(node): string {
    const year = node.attrs?.year as number | null;
    const month = node.attrs?.month as number | null;
    const day = node.attrs?.day as number | null;
    if (year === null || year === undefined) {
      // A year-less node keeps its canonical form; without a month it
      // carries no date at all.
      if (month === null || month === undefined) return "";
      let yearless = `[[date:--${String(month).padStart(2, "0")}`;
      if (day !== null && day !== undefined) yearless += `-${String(day).padStart(2, "0")}`;
      return `${yearless}]]`;
    }
    // Canonical form zero-pads month and day to two digits.
    let form = `[[date:${year}`;
    if (month !== null && month !== undefined) form += `-${String(month).padStart(2, "0")}`;
    if (day !== null && day !== undefined) form += `-${String(day).padStart(2, "0")}`;
    return `${form}]]`;
  },
});
