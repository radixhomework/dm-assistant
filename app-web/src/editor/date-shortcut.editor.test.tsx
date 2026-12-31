import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import type { CalendarSettings } from "@dm/schemas";
import { ProseEditor } from "./prose-editor.js";
import { renderWithProviders } from "../testing/render.js";

// The mounted editor reads the calendar definition through the hook: the
// test hands it one after the mount, as a slow request would.
const state = vi.hoisted(() => ({ definition: null as unknown }));
vi.mock("../calendar/use-calendar.js", () => ({
  useCalendarDefinition: () => ({ definition: state.definition }),
}));

const calendar: CalendarSettings = {
  months: Array.from({ length: 15 }, (_, index) => ({ name: `M${index + 1}`, days: index === 0 ? 30 : 31 })),
  week: { days: 7 },
  dayNames: ["d1", "d2", "d3", "d4", "d5", "d6", "d7"],
  moon: { name: "Lune", cycleDays: 29 },
  currentYear: 842,
};

afterEach(() => {
  cleanup();
  state.definition = null;
});

function mountedEditor(): Editor {
  return (document.querySelector(".ProseMirror") as unknown as { editor: Editor }).editor;
}

/** Types a trailing space at the end of the document, as the DM would. */
function typeTrailingSpace(editor: Editor): void {
  const end = editor.state.doc.content.size - 1;
  editor.view.someProp("handleTextInput", (handler) =>
    handler(editor.view, end, end, " ", () => editor.view.state.tr),
  );
}

describe("the mounted editor's /date shortcut", () => {
  it("follows the calendar definition once it arrives (DM issue #37)", async () => {
    const { rerender } = renderWithProviders(<ProseEditor markdown="" frame={false} />);
    await vi.waitFor(() => expect(mountedEditor()).toBeDefined());
    const editor = mountedEditor();

    // No definition yet: month 13 is beyond the generic twelve.
    editor.commands.setContent("<p>/13-5</p>");
    typeTrailingSpace(editor);
    expect(editor.getJSON().content?.[0]?.content?.[0]?.type).toBe("text");

    // The definition arrives after the mount: the same shortcut converts.
    state.definition = calendar;
    rerender(<ProseEditor markdown="" frame={false} />);
    editor.commands.setContent("<p>/13-5</p>");
    typeTrailingSpace(editor);
    expect(editor.getJSON().content?.[0]?.content?.[0]).toMatchObject({
      type: "calendarDate",
      // Year-less (DM issue #45): the current year is not inherited.
      attrs: { year: null, month: 13, day: 5 },
    });
    // The mounted view shows the month and day, no year; the markdown
    // carries the canonical year-less form.
    await vi.waitFor(() =>
      expect(document.querySelector(".date-node")?.textContent).toBe("5 M13"),
    );
    expect(editor.getMarkdown()).toBe("[[date:--13-05]] ");
  });
});
