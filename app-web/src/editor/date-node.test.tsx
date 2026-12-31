import { describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { buildExtensions } from "./extensions.js";
import { parseDateShortcut } from "./date-node.js";
import { roundTrip } from "./round-trip/round-trip.js";
import type { CalendarSettings } from "@dm/schemas";

/** The shape of an editor JSON node we assert on. */
type JsonNode = {
  type?: string;
  attrs?: Record<string, unknown> | undefined;
  text?: string | undefined;
  content?: JsonNode[] | undefined;
};

/**
 * The `/year[-month[-day]] + space` rule fires through the view's
 * handleTextInput. The document must NOT already contain the trailing
 * space (the HTML parser drops it): the machinery rebuilds the text
 * before the cursor and appends the typed character itself.
 */
function typeTrailingSpace(editor: Editor): void {
  const doc = editor.state.doc;
  const end = doc.content.size - 1;
  editor.view.someProp("handleTextInput", (handler) =>
    handler(editor.view, end, end, " ", () => editor.view.state.tr),
  );
}

/** A fifteen-month calendar whose first month has 30 days. */
const calendar: CalendarSettings = {
  months: Array.from({ length: 15 }, (_, index) => ({ name: `M${index + 1}`, days: index === 0 ? 30 : 31 })),
  week: { days: 7 },
  dayNames: ["d1", "d2", "d3", "d4", "d5", "d6", "d7"],
  moon: { name: "Lune", cycleDays: 29 },
  currentYear: 842,
};

function editorWith(text: string, world: CalendarSettings | null = null): Editor {
  const editor = new Editor({ extensions: buildExtensions({ calendar: () => world }) });
  editor.commands.setContent(`<p>${text}</p>`);
  return editor;
}

function childrenOf(editor: Editor): JsonNode[] {
  return (editor.getJSON().content?.[0]?.content ?? []) as JsonNode[];
}

describe("the /date input rule", () => {
  it("accepts the full, partial and guarded forms", () => {
    const cases = [
      { text: "/842-3-12", type: "calendarDate", attrs: { year: 842, month: 3, day: 12 } },
      { text: "/842", type: "calendarDate", attrs: { year: 842, month: null, day: null } },
      { text: "/-1200-7", type: "calendarDate", attrs: { year: -1200, month: 7, day: null } },
      { text: "/-120-7-5", type: "calendarDate", attrs: { year: -120, month: 7, day: 5 } },
      { text: "/1", type: "calendarDate", attrs: { year: 1, month: null, day: null } },
    ];
    for (const c of cases) {
      const editor = editorWith(c.text);
      typeTrailingSpace(editor);
      const [node, tail] = childrenOf(editor);
      expect(node?.type, c.text).toBe("calendarDate");
      expect(node?.attrs, c.text).toMatchObject(c.attrs);
      expect(tail?.text, c.text).toBe(" ");
      editor.destroy();
    }
  });

  it("keeps invalid dates and fractions as typed text", () => {
    for (const text of ["/842-13-40", "/0-3-12", "1/2", "10/12", "895/925"]) {
      const editor = editorWith(text);
      typeTrailingSpace(editor);
      const [node] = childrenOf(editor);
      expect(node?.type, text).toBe("text");
      editor.destroy();
    }
  });
});

describe("the /date shortcut by the shape of its parts (DM issues #37, #45)", () => {
  it("reads two positive parts as a year-less month and day", () => {
    const editor = editorWith("/3-12", calendar);
    typeTrailingSpace(editor);
    const [node] = childrenOf(editor);
    expect(node?.type).toBe("calendarDate");
    // No year is inherited from the calendar's current year (842).
    expect(node?.attrs).toMatchObject({ year: null, month: 3, day: 12 });
    editor.destroy();
    // Not a year and a month: 12 is the month, 5 the day.
    const second = editorWith("/12-05", calendar);
    typeTrailingSpace(second);
    expect(childrenOf(second)[0]?.attrs).toMatchObject({ year: null, month: 12, day: 5 });
    second.destroy();
  });

  it("reads the two-part form without a calendar definition", () => {
    const editor = editorWith("/3-12");
    typeTrailingSpace(editor);
    expect(childrenOf(editor)[0]).toMatchObject({
      type: "calendarDate",
      attrs: { year: null, month: 3, day: 12 },
    });
    editor.destroy();
    expect(parseDateShortcut({ first: "3", second: "12" }, null)).toEqual({
      year: null,
      month: 3,
      day: 12,
    });
  });

  it("reads a leading minus sign as a year and a month", () => {
    const editor = editorWith("/-5-12", calendar);
    typeTrailingSpace(editor);
    expect(childrenOf(editor)[0]?.attrs).toMatchObject({ year: -5, month: 12, day: null });
    editor.destroy();
  });

  it("bounds the month by the definition's month count and the day by its month", () => {
    const accepted = editorWith("/842-13-20", calendar);
    typeTrailingSpace(accepted);
    expect(childrenOf(accepted)[0]?.attrs).toMatchObject({ year: 842, month: 13, day: 20 });
    accepted.destroy();
    for (const text of ["/842-16-1", "/842-1-31", "/13-32", "/0-3", "/1-31"]) {
      const editor = editorWith(text, calendar);
      typeTrailingSpace(editor);
      expect(childrenOf(editor)[0]?.type, text).toBe("text");
      editor.destroy();
    }
    const lastDay = editorWith("/842-1-30", calendar);
    typeTrailingSpace(lastDay);
    expect(childrenOf(lastDay)[0]?.type).toBe("calendarDate");
    lastDay.destroy();
    const yearlessLastDay = editorWith("/1-30", calendar);
    typeTrailingSpace(yearlessLastDay);
    expect(childrenOf(yearlessLastDay)[0]?.attrs).toMatchObject({ year: null, month: 1, day: 30 });
    yearlessLastDay.destroy();
  });

  it("bounds the year-less form by the generic month count and day without a definition", () => {
    for (const text of ["/13-1", "/2-32"]) {
      const editor = editorWith(text);
      typeTrailingSpace(editor);
      expect(childrenOf(editor)[0]?.type, text).toBe("text");
      editor.destroy();
    }
    expect(parseDateShortcut({ first: "12", second: "31" }, null)).toEqual({
      year: null,
      month: 12,
      day: 31,
    });
  });

  it("reads the dated forms as before, whatever the calendar", () => {
    const cases = [
      { text: "/842-3-12", attrs: { year: 842, month: 3, day: 12 } },
      { text: "/-1200-7", attrs: { year: -1200, month: 7, day: null } },
      { text: "/-120-7-5", attrs: { year: -120, month: 7, day: 5 } },
      { text: "/1", attrs: { year: 1, month: null, day: null } },
    ];
    for (const c of cases) {
      const editor = editorWith(c.text, calendar);
      typeTrailingSpace(editor);
      expect(childrenOf(editor)[0]?.type, c.text).toBe("calendarDate");
      expect(childrenOf(editor)[0]?.attrs, c.text).toMatchObject(c.attrs);
      editor.destroy();
    }
  });
});

describe("the year-less date node in markdown (DM issue #45)", () => {
  it("round-trips the canonical year-less form byte-for-byte", () => {
    const markdown =
      "Le [[date:--03-12]] de chaque année ; le mois [[date:--07]] ; datée [[date:-120-07]].";
    expect(roundTrip(markdown)).toBe(markdown);
  });

  it("reads a dated node with a negative year as dated, never as year-less", () => {
    expect(
      roundTrip("[[date:-120-07]]", buildExtensions({ calendar: () => calendar })),
    ).toBe("[[date:-120-07]]");
  });

  it("serializes a year-less node in its canonical form, month and day padded", () => {
    expect(roundTrip("Le [[date:--3-7]] et le [[date:--7]].")).toBe(
      "Le [[date:--03-07]] et le [[date:--07]].",
    );
  });

  it("keeps a three-digit day on reload, year-less or dated", () => {
    // A month may last up to 400 days (calendar settings): day 100 must
    // not turn back into text on the next load.
    expect(roundTrip("[[date:--01-100]] [[date:842-01-100]]")).toBe(
      "[[date:--01-100]] [[date:842-01-100]]",
    );
    const longMonth: CalendarSettings = { ...calendar, months: [{ name: "Long", days: 400 }] };
    for (const [text, attrs] of [
      ["/1-100", { year: null, month: 1, day: 100 }],
      ["/842-1-400", { year: 842, month: 1, day: 400 }],
    ] as const) {
      const editor = editorWith(text, longMonth);
      typeTrailingSpace(editor);
      expect(childrenOf(editor)[0], text).toMatchObject({ type: "calendarDate", attrs });
      editor.destroy();
    }
    // Beyond the month's length, the pattern stays text.
    const over = editorWith("/842-1-401", longMonth);
    typeTrailingSpace(over);
    expect(childrenOf(over)[0]?.type).toBe("text");
    over.destroy();
  });
});
