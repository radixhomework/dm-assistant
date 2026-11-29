import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import { ProseEditor } from "./prose-editor.js";
import { renderWithProviders } from "../testing/render.js";

/**
 * The Reference channel (external-references spec): the editor toolbar
 * button opens a lookup-only panel over the deep-link catalogue - search
 * plus source and kind filters, entries open in a new tab (noopener),
 * and activating an entry never inserts anything into the content.
 */

const ENTRIES = [
  { id: "r1", sourceId: "s1", sourceName: "aidedd.org", kind: "monster", name: "Goblin", url: "https://aidedd.org/dnd/monstres.php?cle=goblin" },
  { id: "r2", sourceId: "s1", sourceName: "aidedd.org", kind: "item", name: "Épée courte", url: "https://aidedd.org/dnd/objets.php?cle=epee-courte" },
  { id: "r3", sourceId: "s2", sourceName: "5e.tools", kind: "monster", name: "Zombie", url: "https://5e.tools/bestiary.html#zombie" },
  { id: "r4", sourceId: "s2", sourceName: "5e.tools", kind: "monster", name: "Goblin", url: "https://5e.tools/bestiary.html#goblin" },
];

beforeEach(() => {
  document.documentElement.lang = "en";
  document.body.innerHTML = "";
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    if (input === "/api/external-refs") {
      return { ok: true, json: async () => ENTRIES };
    }
    return { ok: true, json: async () => null };
  }));
});

function openPanel(): void {
  fireEvent.click(screen.getByRole("button", { name: "Reference lookup" }));
}

describe("Reference channel (external-references spec)", () => {
  it("opens from the editor toolbar and lists the catalogue", async () => {
    const onChange = vi.fn();
    renderWithProviders(<ProseEditor markdown="" onChange={onChange} />);
    openPanel();
    await vi.waitFor(() => expect(screen.getByRole("dialog")).toBeDefined());
    await vi.waitFor(() => expect(screen.getAllByRole("link", { name: "Goblin" }).length).toBe(2));
    // Grouped by source then kind, alphabetically.
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getAllByText("aidedd.org").length).toBeGreaterThanOrEqual(1);
    expect(within(dialog).getAllByText("5e.tools").length).toBeGreaterThanOrEqual(1);
  });

  it("filters by name fragment (accent-insensitive) and by kind", async () => {
    const onChange = vi.fn();
    renderWithProviders(<ProseEditor markdown="" onChange={onChange} />);
    openPanel();
    await vi.waitFor(() => expect(screen.getAllByRole("link", { name: "Goblin" }).length).toBe(2));
    const dialog = screen.getByRole("dialog");
    // Accent-insensitive fragment: "epee" finds the Épée courte entry.
    fireEvent.change(within(dialog).getByLabelText("Search by name"), {
      target: { value: "epee" },
    });
    await vi.waitFor(() =>
      expect(within(dialog).queryAllByRole("link", { name: "Goblin" })).toHaveLength(0),
    );
    expect(within(dialog).getByRole("link", { name: "Épée courte" })).toBeDefined();
    // No match -> the empty state.
    fireEvent.change(within(dialog).getByLabelText("Search by name"), {
      target: { value: "zzz" },
    });
    expect(within(dialog).getByText("No matching entry.")).toBeDefined();
    // Clearing restores the catalogue; the kind filter narrows further.
    fireEvent.change(within(dialog).getByLabelText("Search by name"), {
      target: { value: "" },
    });
    await vi.waitFor(() => expect(screen.getAllByRole("link", { name: "Goblin" }).length).toBe(2));
    fireEvent.change(within(dialog).getByLabelText("Kind"), {
      target: { value: "monster" },
    });
    expect(within(dialog).queryByRole("link", { name: "Épée courte" })).toBeNull();
    // "Goblin" lives under both sources - two links after the kind filter.
    expect(within(dialog).getAllByRole("link", { name: "Goblin" })).toHaveLength(2);
    expect(within(dialog).getByRole("link", { name: "Zombie" })).toBeDefined();
  });

  it("inserts the token at the caret from the panel's insert action", async () => {
    const onChange = vi.fn();
    renderWithProviders(<ProseEditor markdown="" onChange={onChange} />);
    openPanel();
    await vi.waitFor(() => expect(screen.getAllByRole("link", { name: "Goblin" }).length).toBe(2));
    fireEvent.click(screen.getAllByRole("button", { name: "Insert $Goblin into the text" })[0]!);
    // The token lands in the content (serialized $Goblin) and the
    // panel closes; the catalogue URLs never enter the markdown.
    await vi.waitFor(() => {
      const emitted = onChange.mock.calls.map((call) => String(call[0]));
      expect(emitted.some((markdown) => markdown.includes("$Goblin"))).toBe(true);
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    const emitted = onChange.mock.calls.map((call) => String(call[0]));
    expect(emitted.every((markdown) => !markdown.includes("5e.tools"))).toBe(true);
  });

  it("keeps the link action insertion-free: activating an entry link inserts nothing", async () => {
    const onChange = vi.fn();
    renderWithProviders(<ProseEditor markdown="" onChange={onChange} />);
    openPanel();
    await vi.waitFor(() => expect(screen.getAllByRole("link", { name: "Goblin" }).length).toBe(2));
    fireEvent.click(screen.getAllByRole("link", { name: "Goblin" })[0]!);
    // No insert: the markdown emitted through onChange never carries the
    // catalogue strings (ProseEditor emits "" on mount - only those count).
    await new Promise((resolve) => setTimeout(resolve, 10));
    const emitted = onChange.mock.calls.map((call) => String(call[0]));
    const touched = emitted.some(
      (markdown) => markdown.includes("aidedd.org") || markdown.includes("Goblin"),
    );
    expect(touched).toBe(false);
    // The panel survives: no insert, no forced close, no navigation.
    expect(screen.getByRole("dialog")).toBeDefined();
  });
});
