import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { ProseEditor } from "./prose-editor.js";
import { renderWithProviders } from "../testing/render.js";

describe("ProseEditor toolbar", () => {
  it("toggles bold and emits the markdown through onChange", () => {
    const onChange = vi.fn();
    renderWithProviders(<ProseEditor markdown="" onChange={onChange} />);
    const toolbar = screen.getByRole("toolbar", { name: "Formatting toolbar" });
    const bold = [...toolbar.querySelectorAll("button")].find((b) => b.textContent === "B")!;
    bold.click();
    const pm = document.querySelector(".ProseMirror") as HTMLElement & {
      editor: { commands: { insertContent: (c: string) => void } };
    };
    pm.editor.commands.insertContent("strong words");
    expect(onChange.mock.calls.at(-1)![0] as string).toContain("**strong words**");
  });

  it("sets a link through the prompt", () => {
    const onChange = vi.fn();
    renderWithProviders(<ProseEditor markdown="" onChange={onChange} />);
    const pm = document.querySelector(".ProseMirror") as HTMLElement & {
      editor: { commands: { insertContent: (c: string) => void; selectAll?: () => void; setTextSelection?: (r: { from: number; to: number }) => void; state: { doc: { content: { size: number } } } } };
    };
    pm.editor.commands.insertContent("a linked word");
    pm.editor.commands.selectAll?.();
    vi.spyOn(window, "prompt").mockReturnValue("https://example.com");
    const toolbar = screen.getByRole("toolbar", { name: "Formatting toolbar" });
    const link = [...toolbar.querySelectorAll("button")].find((b) => b.title === "Link")!;
    link.click();
    expect(onChange.mock.calls.at(-1)![0] as string).toContain("https://example.com");
    // An empty prompt removes the link instead of setting an empty href.
    const emptyPrompt = vi.spyOn(window, "prompt").mockReturnValue("");
    link.click();
    const markdown = onChange.mock.calls.at(-1)![0] as string;
    expect(markdown).not.toContain("https://example.com");
    emptyPrompt.mockRestore();
  });

  it("inserts the chosen asset at the caret, alt from the file name", async () => {
    const onChange = vi.fn();
    renderWithProviders(
      <ProseEditor
        markdown=""
        onChange={onChange}
        onPickImage={async () => ({ path: "/api/assets/a1", fileName: "north-realm.png" })}
      />,
    );
    const toolbar = screen.getByRole("toolbar", { name: "Formatting toolbar" });
    const image = [...toolbar.querySelectorAll("button")].find((b) => b.title === "Image")!;
    image.click();
    await vi.waitFor(() => {
      const markdown = onChange.mock.calls.at(-1)?.[0] as string | undefined;
      expect(markdown).toContain("![north-realm](/api/assets/a1)");
    });
  });

  it("inserts an uploaded asset the same way", async () => {
    const onChange = vi.fn();
    renderWithProviders(
      <ProseEditor
        markdown=""
        onChange={onChange}
        onPickImage={async () => ({ path: "/api/assets/new", fileName: "fresh.png" })}
      />,
    );
    const toolbar = screen.getByRole("toolbar", { name: "Formatting toolbar" });
    const image = [...toolbar.querySelectorAll("button")].find((b) => b.title === "Image")!;
    image.click();
    await vi.waitFor(() => {
      const markdown = onChange.mock.calls.at(-1)?.[0] as string | undefined;
      expect(markdown).toContain("![fresh](/api/assets/new)");
    });
  });

  it("inserts nothing when the pick is cancelled and never shows a prompt", async () => {
    const onChange = vi.fn();
    const prompt = vi.spyOn(window, "prompt");
    renderWithProviders(
      <ProseEditor
        markdown=""
        onChange={onChange}
        onPickImage={async () => null}
      />,
    );
    const toolbar = screen.getByRole("toolbar", { name: "Formatting toolbar" });
    const image = [...toolbar.querySelectorAll("button")].find((b) => b.title === "Image")!;
    image.click();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(prompt).not.toHaveBeenCalled();
    expect(onChange.mock.calls.at(-1)?.[0] as string).toBe("");
    prompt.mockRestore();
  });

  it("does not insert a dice node when the prompt is cancelled", () => {
    const onChange = vi.fn();
    const prompt = vi.spyOn(window, "prompt").mockReturnValue(null);
    renderWithProviders(<ProseEditor markdown="" onChange={onChange} />);
    const highlightToolbar = screen.getByRole("toolbar", { name: "Highlight blocks" });
    const dice = [...highlightToolbar.querySelectorAll("button")].find(
      (b) => (b.getAttribute("aria-label") ?? "").startsWith("Dice roll"),
    )!;
    dice.click();
    // No node, and the markdown stayed empty (ProseEditor emits an
    // initial "" through onChange on mount — only the node matters).
    expect(document.querySelector(".dice-node")).toBeNull();
    expect((onChange.mock.calls.at(-1)?.[0] as string) ?? "").toBe("");
    prompt.mockRestore();
  });

  it.each([
    { year: "842", day: "12", expected: "[[date:842-01-12]]" },
    { year: "", day: "100", expected: "[[date:--01-100]]" },
  ])("round-trips $expected through the calendar picker", async ({ year, day, expected }) => {
    // The world definition feeds the picker; the fallback covers the
    // generic months without one.
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (input === "/api/settings/calendar") {
          return {
            ok: true,
            json: async () => ({
              months: [{ name: "M1", days: 400 }, { name: "M2", days: 31 }],
              week: { days: 8 },
              dayNames: ["d1", "d2", "d3", "d4", "d5", "d6", "d7", "d8"],
              moon: { name: "Lune", cycleDays: 29 },
              currentYear: 842,
            }),
          };
        }
        return { ok: true, status: 204, json: async () => ({}) };
      }),
    );
    const onChange = vi.fn();
    const { unmount } = renderWithProviders(<ProseEditor markdown="" onChange={onChange} />);
    const dateButton = [...document.querySelectorAll('button[title^="Date"]')][0] as HTMLButtonElement;
    if (!dateButton) throw new Error("date button missing");
    fireEvent.click(dateButton);
    await vi.waitFor(() =>
      expect(document.querySelectorAll('select[aria-label="Month"]').length).toBeGreaterThan(0),
    );
    // The year defaults to the world's current year (842), adopted once
    // the definition arrives.
    const yearInput = document.querySelector('input[type="number"]') as HTMLInputElement;
    await vi.waitFor(() => expect(yearInput.value).toBe("842"));
    fireEvent.change(yearInput, { target: { value: year } });
    const monthSelect = document.querySelector('select[aria-label="Month"]') as HTMLSelectElement;
    const monthOption = [...monthSelect.options].find((o) => o.textContent === "M1")!;
    fireEvent.change(monthSelect, { target: { value: monthOption.value } });
    const daySelect = document.querySelector('select[aria-label="Day"]') as HTMLSelectElement;
    fireEvent.change(daySelect, { target: { value: day } });
    const insert = [...document.querySelectorAll("button")].find((b) => b.textContent === "Insert") as HTMLButtonElement;
    insert.click();
    await vi.waitFor(() => {
      expect(document.querySelector(".date-node")).not.toBeNull();
      expect(onChange.mock.lastCall?.[0]).toBe(expected);
    });
    // The picker closed after inserting.
    expect(document.querySelectorAll('select[aria-label="Month"]')).toHaveLength(0);

    const markdown = onChange.mock.lastCall![0] as string;
    unmount();
    renderWithProviders(<ProseEditor markdown={markdown} />);
    await vi.waitFor(() => {
      const node = document.querySelector(".date-node");
      expect(node).not.toBeNull();
      expect(node?.getAttribute("data-year")).toBe(year || null);
      expect(node?.getAttribute("data-month")).toBe("1");
      expect(node?.getAttribute("data-day")).toBe(day);
    });
  });

  it("inserts a dice node through the toolbar prompt", async () => {
    const onChange = vi.fn();
    const prompt = vi.spyOn(window, "prompt").mockReturnValue("2d6");
    renderWithProviders(<ProseEditor markdown="" onChange={onChange} />);
    const diceButton = document.querySelector(
      'button[aria-label^="Dice roll"]',
    ) as HTMLButtonElement | null;
    if (!diceButton) throw new Error("dice button missing");
    fireEvent.click(diceButton);
    await vi.waitFor(() => {
      const dice = document.querySelector(".dice-node");
      expect(dice).not.toBeNull();
      expect(dice!.textContent).toBe("2d6 (7)");
    });
    const markdown = onChange.mock.calls.at(-1)![0] as string;
    expect(markdown).toContain("[[dice:2d6]]");
    prompt.mockRestore();
  });

  it("inserts a highlight block from its icon and keeps it out of typed blocks", () => {
    const onChange = vi.fn();
    renderWithProviders(<ProseEditor markdown="" onChange={onChange} />);
    const highlightToolbar = screen.getByRole("toolbar", { name: "Highlight blocks" });
    const attention = [...highlightToolbar.querySelectorAll("button")].find(
      (b) => b.getAttribute("aria-label") === "Attention point",
    );
    if (!attention) throw new Error("attention button missing");
    fireEvent.click(attention);
    expect(document.querySelector('[data-typed-block="attention"]')).not.toBeNull();
    // Clicking again — the caret still sits inside the inserted block —
    // lands the new block AFTER the outermost container instead of
    // nesting inside it. (No synthetic mousedown here: ProseMirror's
    // positioning code needs elementFromPoint, missing in jsdom.)
    fireEvent.click(attention);
    expect(document.querySelectorAll('[data-typed-block="attention"]')).toHaveLength(2);
    const markdown = onChange.mock.calls.at(-1)![0] as string;
    expect(markdown).toContain(":::attention");
  });

  it("inserts the annotated to-be-specified marker from the prompt, caret after it", () => {
    const onChange = vi.fn();
    vi.spyOn(window, "prompt").mockReturnValue("founding date");
    renderWithProviders(<ProseEditor markdown="" onChange={onChange} />);
    const toolbar = screen.getByRole("toolbar", { name: "Highlight blocks" });
    const button = [...toolbar.querySelectorAll("button")].find((b) =>
      b.title.startsWith("Insert a [TO BE SPECIFIED]"),
    )!;
    button.click();
    // The serializer escapes the brackets; the marker stays literal text.
    const markdown = onChange.mock.calls.at(-1)![0] as string;
    const backslash = String.fromCharCode(92);
    expect(markdown.replaceAll(backslash, "")).toBe("[TO BE SPECIFIED: founding date]");
    // Whatever the DM types next lands after the marker, never in its note.
    const pm = document.querySelector(".ProseMirror") as unknown as {
      editor: {
        state: {
          selection: { to: number };
          doc: { textBetween: (from: number, to: number) => string };
        };
      };
    };
    const caret = pm.editor.state.selection.to;
    expect(pm.editor.state.doc.textBetween(caret - 1, caret)).toBe("]");
  });

  it("inserts a bare to-be-specified marker on an empty note, nothing on cancel", () => {
    const onChange = vi.fn();
    const prompt = vi.spyOn(window, "prompt").mockReturnValue("");
    renderWithProviders(<ProseEditor markdown="" onChange={onChange} />);
    const toolbar = screen.getByRole("toolbar", { name: "Highlight blocks" });
    const button = [...toolbar.querySelectorAll("button")].find((b) =>
      b.title.startsWith("Insert a [TO BE SPECIFIED]"),
    )!;
    button.click();
    const backslash = String.fromCharCode(92);
    const bare = onChange.mock.calls.at(-1)![0] as string;
    expect(bare.replaceAll(backslash, "")).toBe("[TO BE SPECIFIED]");
    const callsBeforeCancel = onChange.mock.calls.length;
    prompt.mockReturnValue(null);
    button.click();
    expect(onChange.mock.calls).toHaveLength(callsBeforeCancel);
    prompt.mockRestore();
  });

  it("keeps toolbars out of the Tab order", () => {
    renderWithProviders(<ProseEditor markdown="" onChange={vi.fn()} />);
    for (const toolbar of document.querySelectorAll('[role="toolbar"]')) {
      expect(toolbar.getAttribute("tabindex")).toBe("-1");
      for (const button of toolbar.querySelectorAll("button")) {
        expect(button.getAttribute("tabindex")).toBe("-1");
      }
    }
  });

  it("inserts a table with a header row from the toolbar", async () => {
    const onChange = vi.fn();
    renderWithProviders(<ProseEditor markdown="" onChange={onChange} />);
    const tableButton = document.querySelector(
      'button[aria-label="Table"]',
    ) as HTMLButtonElement | null;
    if (!tableButton) throw new Error("table button missing");
    fireEvent.click(tableButton);
    await vi.waitFor(() => {
      const table = document.querySelector(".ProseMirror table");
      expect(table).not.toBeNull();
      // A 3×3 grid whose first row is the header (rows includes it).
      expect(table!.querySelectorAll("tr")).toHaveLength(3);
      expect(table!.querySelectorAll("th")).toHaveLength(3);
    });
    // The markdown serialization emits GFM.
    const markdown = onChange.mock.calls.at(-1)![0] as string;
    expect(markdown).toContain("|");
  });
});
