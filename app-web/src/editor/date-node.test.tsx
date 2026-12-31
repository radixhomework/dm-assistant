import { describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { buildExtensions } from "./extensions.js";
import { parseDateShortcut } from "./date-node.js";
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

describe("the /date shortcut by the shape of its parts (DM issue #37)", () => {
  it("reads two positive parts as month and day in the current year", () => {
    const editor = editorWith("/3-12", calendar);
    typeTrailingSpace(editor);
    const [node] = childrenOf(editor);
    expect(node?.type).toBe("calendarDate");
    expect(node?.attrs).toMatchObject({ year: 842, month: 3, day: 12 });
    editor.destroy();
    // Not a year and a month: 12 is the month, 5 the day.
    const second = editorWith("/12-05", calendar);
    typeTrailingSpace(second);
    expect(childrenOf(second)[0]?.attrs).toMatchObject({ year: 842, month: 12, day: 5 });
    second.destroy();
  });

  it("keeps the two-part form as text without a known current year", () => {
    const editor = editorWith("/3-12");
    typeTrailingSpace(editor);
    expect(childrenOf(editor)[0]?.type).toBe("text");
    editor.destroy();
    expect(parseDateShortcut({ first: "3", second: "12" }, null)).toBeNull();
    expect(
      parseDateShortcut({ first: "3", second: "12" }, { ...calendar, currentYear: undefined as never }),
    ).toBeNull();
  });

  it.each([999_999, -999_999, 1_000_000, -1_000_000])(
    "only inserts an inherited year %i if Markdown can represent it",
    (currentYear) => {
      const editor = editorWith("/3-12", { ...calendar, currentYear });
      typeTrailingSpace(editor);
      const [node] = childrenOf(editor);
      if (Math.abs(currentYear) === 999_999) {
        expect(node?.type).toBe("calendarDate");
        expect(node?.attrs?.year).toBe(currentYear);
      } else {
        expect(node).toMatchObject({ type: "text", text: "/3-12" });
      }
      editor.destroy();
    },
  );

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
    for (const text of ["/842-16-1", "/842-1-31", "/13-32", "/0-3"]) {
      const editor = editorWith(text, calendar);
      typeTrailingSpace(editor);
      expect(childrenOf(editor)[0]?.type, text).toBe("text");
      editor.destroy();
    }
    const lastDay = editorWith("/842-1-30", calendar);
    typeTrailingSpace(lastDay);
    expect(childrenOf(lastDay)[0]?.type).toBe("calendarDate");
    lastDay.destroy();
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
