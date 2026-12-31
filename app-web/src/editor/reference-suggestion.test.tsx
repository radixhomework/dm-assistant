import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createRef } from "react";
import { Editor } from "@tiptap/core";
import { buildExtensions } from "./extensions.js";
import {
  RefList,
  referenceSuggestion,
  type RefListHandle,
} from "./reference-suggestion.js";
import { renderWithProviders } from "../testing/render.js";

vi.mock("@tiptap/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tiptap/react")>();
  class FakeRenderer {
    element: HTMLElement = document.createElement("div");
    ref: { onKeyDown?: (event: KeyboardEvent) => boolean } | null = null;
    updateProps: (next: { props: { clientRect?: () => DOMRect | null } }) => void = () => undefined;
    constructor(_component: unknown, props: { props: { clientRect?: () => DOMRect | null } }) {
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

const CATALOGUE = [
  { id: "r1", sourceId: "s1", sourceName: "aidedd.org", kind: "monster", name: "Goblin", url: "https://aidedd.org/dnd/monstres.php?cle=goblin" },
  { id: "r2", sourceId: "s1", sourceName: "aidedd.org", kind: "item", name: "Épée courte", url: "https://aidedd.org/dnd/objets.php?cle=epee-courte" },
  { id: "r3", sourceId: "s2", sourceName: "5e.tools", kind: "monster", name: "Zombie", url: "https://5e.tools/bestiary.html#zombie" },
];

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("referenceSuggestion", () => {
  it("queries the DM-wide read and filters names accent-insensitively", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => okResponse(CATALOGUE)));
    const items = await referenceSuggestion.items!({ query: "epee", editor: headlessEditor(), signal: null as never });
    expect(items).toEqual([CATALOGUE[1]]);
    const all = await referenceSuggestion.items!({ query: "", editor: headlessEditor(), signal: null as never });
    expect(all).toHaveLength(3);
  });

  it("inserts the reference node at the suggestion range", () => {
    const { editor, insertContentAt } = fakeEditor();
    referenceSuggestion.command!({
      editor,
      range: { from: 5, to: 9 },
      props: CATALOGUE[0]!,
      clientRect: null,
    } as never);
    expect(insertContentAt).toHaveBeenCalledWith(
      { from: 5, to: 9 },
      [
        { type: "reference", attrs: { id: "Goblin", label: "Goblin" } },
        { type: "text", text: " " },
      ],
    );
  });

  function headlessEditor(): Editor {
    return new Editor({ extensions: buildExtensions() });
  }

  it("reports Escape as handled and closes the popup", () => {
    document.body.innerHTML = "";
    const lifecycle = referenceSuggestion.render!();
    lifecycle.onBeforeStart!({ clientRect: () => new DOMRect(0, 0, 0, 0), editor: headlessEditor, items: [], command: vi.fn(), decorationNode: null, range: null, query: "", text: "", loading: false } as never);
    const handled = lifecycle.onKeyDown!({ event: new KeyboardEvent("keydown", { key: "Escape" }) } as never);
    expect(handled).toBe(true);
    expect(document.querySelector(".mention-list")).toBeNull();
  });
});

describe("RefList", () => {
  const twoItems = [CATALOGUE[0]!, CATALOGUE[2]!];

  it("renders the empty state when no entry matches", () => {
    renderWithProviders(<RefList items={[]} command={() => undefined} />);
    expect(screen.getByText("No matching reference")).toBeDefined();
  });

  it("renders candidates with their source and inserts on click", () => {
    const command = vi.fn();
    renderWithProviders(<RefList items={twoItems} command={command} />);
    // The entry reads by its name alone in the list, as in the editor.
    expect(screen.getByText("Goblin")).toBeDefined();
    expect(screen.getByText("5e.tools · monster")).toBeDefined();
    expect(document.querySelector(".mention-list-item")?.className).toContain("selected");
    fireEvent.click(screen.getByText("Goblin"));
    expect(command).toHaveBeenCalledWith(CATALOGUE[0]);
  });

  it("navigates with arrows and inserts on Enter through the imperative handle", () => {
    const command = vi.fn();
    const ref = createRef<RefListHandle>();
    renderWithProviders(<RefList ref={ref} items={twoItems} command={command} />);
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
    const ref = createRef<RefListHandle>();
    renderWithProviders(<RefList ref={ref} items={[]} command={command} />);
    act(() => {
      expect(ref.current!.onKeyDown(new KeyboardEvent("keydown", { key: "Enter" }))).toBe(false);
    });
    expect(command).not.toHaveBeenCalled();
  });
});
