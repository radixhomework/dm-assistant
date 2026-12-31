import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createRef } from "react";
import { Editor } from "@tiptap/core";
import { buildExtensions } from "./extensions.js";
import {
  MentionList,
  mentionSuggestion,
  type MentionListHandle,
} from "./mention-suggestion.js";
import { renderWithProviders } from "../testing/render.js";

const { renderItems } = vi.hoisted(() => ({ renderItems: vi.fn() }));

vi.mock("@tiptap/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tiptap/react")>();
  class FakeRenderer {
    element: HTMLElement = document.createElement("div");
    ref: { onKeyDown?: (event: KeyboardEvent) => boolean } | null = null;
    updateProps(next: { items?: unknown }) {
      renderItems(next.items);
    }
    constructor(_component: unknown, props: { props: { clientRect?: () => DOMRect | null; items?: unknown } }) {
      renderItems(props.props.items);
      this.element.className = "mention-list";
      this.element.style.position = "fixed";
      document.body.appendChild(this.element);
      this.position(props.props.clientRect?.());
    }
    position(rect?: DOMRect | null) {
      if (rect) this.element.style.top = `${rect.bottom + 4}px`;
    }
    destroy() {
      this.element.remove();
    }
  }
  return { ...actual, ReactRenderer: FakeRenderer as unknown as typeof actual.ReactRenderer };
});


function fakeEditor() {
  const insertContentAt = vi.fn(() => ({ run: () => undefined }));
  const focus = vi.fn(() => ({ insertContentAt }));
  return { editor: { chain: () => ({ focus }) } as unknown as Editor, insertContentAt };
}

function okResponse(body: unknown) {
  return { ok: true, status: 200, json: async () => body };
}

afterEach(() => {
  renderItems.mockClear();
  vi.unstubAllGlobals();
});

describe("mentionSuggestion", () => {
  it("queries the autocomplete endpoint and maps candidates", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => okResponse([
      { slug: "osgwirond", title: "Osgwirond", type: "places" },
    ])));
    const items = await mentionSuggestion.items!({ query: "osg", editor: headlessEditor(), signal: null as never });
    expect(items).toEqual([{ slug: "osgwirond", title: "Osgwirond", type: "places" }]);
  });

  it("inserts the mention node at the suggestion range", () => {
    const { editor, insertContentAt } = fakeEditor();
    mentionSuggestion.command!({
      editor,
      range: { from: 5, to: 9 },
      props: { slug: "osgwirond", title: "Osgwirond", type: "places" },
      clientRect: null,
    } as never);
    expect(insertContentAt).toHaveBeenCalledWith(
      { from: 5, to: 9 },
      [
        { type: "mention", attrs: { id: "osgwirond", label: "Osgwirond" } },
        { type: "text", text: " " },
      ],
    );
  });

  function headlessEditor(): Editor {
    return new Editor({ extensions: buildExtensions() });
  }

  it("reports Escape as handled and closes the popup", () => {
    document.body.innerHTML = "";
    const lifecycle = mentionSuggestion.render!();
    lifecycle.onBeforeStart!({ clientRect: () => new DOMRect(0, 0, 0, 0), editor: headlessEditor, items: [], command: vi.fn(), decorationNode: null, range: null, query: "", text: "", loading: false } as never);
    const handled = lifecycle.onKeyDown!({ event: new KeyboardEvent("keydown", { key: "Escape" }) } as never);
    expect(handled).toBe(true);
    expect(document.querySelector(".mention-list")).toBeNull();
  });
});

describe("the @ trigger after an apostrophe", () => {
  /** A paragraph holding `prefix`, then `typed` inserted at its end as a
   * keystroke would — the suggestion plugin reads the transaction. */
  function typeAfter(prefix: string, typed: string): Editor {
    const editor = new Editor({ extensions: buildExtensions() });
    editor.commands.setContent(`<p>${prefix}</p>`);
    const end = editor.state.doc.content.size - 1;
    editor.view.dispatch(editor.state.tr.insertText(typed, end));
    return editor;
  }

  function stubRecords() {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => okResponse([{ slug: "garde", title: "Garde", type: "places" }])),
    );
  }

  it.each(["l’", "d'", "L‘", "lʼ", "l´"])(
    "opens the popup when the trigger follows the apostrophe of %j",
    async (prefix) => {
      document.body.innerHTML = "";
      stubRecords();
      const editor = typeAfter(prefix, "@ga");
      await vi.waitFor(() => {
        expect(document.querySelector(".mention-list")).not.toBeNull();
        expect(renderItems).toHaveBeenLastCalledWith([
          { slug: "garde", title: "Garde", type: "places" },
        ]);
      });
      editor.destroy();
    },
  );

  it("opens the popup after a space, as before", async () => {
    document.body.innerHTML = "";
    stubRecords();
    // Typed in one transaction: the HTML parser drops a trailing space.
    const editor = typeAfter("", "voir @ga");
    await vi.waitFor(() =>
      expect(document.querySelector(".mention-list")).not.toBeNull(),
    );
    editor.destroy();
  });

  it("stays closed when the trigger is glued to a word", async () => {
    document.body.innerHTML = "";
    stubRecords();
    const editor = typeAfter("a", "@ga");
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(document.querySelector(".mention-list")).toBeNull();
    editor.destroy();
  });
});

describe("MentionList", () => {
  const twoItems = [
    { slug: "osgwirond", title: "Osgwirond", type: "places" },
    { slug: "city-of-glass", title: "City of Glass", type: "places" },
  ];

  it("renders the empty state when no record matches", () => {
    renderWithProviders(<MentionList items={[]} command={() => undefined} />);
    expect(screen.getByText("No matching record")).toBeDefined();
  });

  it("renders candidates and inserts on click", () => {
    const command = vi.fn();
    renderWithProviders(<MentionList items={twoItems} command={command} />);
    expect(screen.getByText("Osgwirond")).toBeDefined();
    expect(document.querySelector(".mention-list-item")?.className).toContain("selected");
    fireEvent.click(screen.getByText("Osgwirond"));
    expect(command).toHaveBeenCalledWith(expect.objectContaining({ slug: "osgwirond" }));
  });

  it("navigates with arrows and inserts on Enter through the imperative handle", () => {
    const command = vi.fn();
    const ref = createRef<MentionListHandle>();
    renderWithProviders(<MentionList ref={ref} items={twoItems} command={command} />);
    expect(ref.current).not.toBeNull();
    act(() => {
      expect(ref.current!.onKeyDown(new KeyboardEvent("keydown", { key: "ArrowDown" }))).toBe(true);
    });
    expect(document.querySelectorAll(".mention-list-item")[1].className).toContain("selected");
    act(() => {
      expect(ref.current!.onKeyDown(new KeyboardEvent("keydown", { key: "ArrowUp" }))).toBe(true);
    });
    expect(document.querySelectorAll(".mention-list-item")[0].className).toContain("selected");
    act(() => {
      expect(ref.current!.onKeyDown(new KeyboardEvent("keydown", { key: "Enter" }))).toBe(true);
    });
    expect(command).toHaveBeenCalledWith(twoItems[0]);
  });

  it("passes Enter through when the list has no candidates", () => {
    const command = vi.fn();
    const ref = createRef<MentionListHandle>();
    renderWithProviders(<MentionList ref={ref} items={[]} command={command} />);
    act(() => {
      expect(ref.current!.onKeyDown(new KeyboardEvent("keydown", { key: "Enter" }))).toBe(false);
    });
    expect(command).not.toHaveBeenCalled();
  });
});
