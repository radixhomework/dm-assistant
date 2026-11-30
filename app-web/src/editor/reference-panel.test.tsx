import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import { ProseEditor } from "./prose-editor.js";
import { renderWithProviders } from "../testing/render.js";

/**
 * The Reference channel (external-references spec): the editor toolbar
 * button opens a panel over the deep-link catalogue — search plus
 * source and kind filters. Each entry opens its link in a new tab
 * (noopener) without touching the content, or inserts its `$name`
 * token at the caret. A failed read is stated and retried, never shown
 * as an empty catalogue.
 */

/**
 * The catalogue in the server's order — source, then kind, then name —
 * which the grouping relies on.
 */
const ENTRIES = [
  { id: "r4", sourceId: "s2", sourceName: "5e.tools", kind: "monster", name: "Goblin", url: "https://5e.tools/bestiary.html#goblin" },
  { id: "r3", sourceId: "s2", sourceName: "5e.tools", kind: "monster", name: "Zombie", url: "https://5e.tools/bestiary.html#zombie" },
  { id: "r2", sourceId: "s1", sourceName: "aidedd.org", kind: "item", name: "Épée courte", url: "https://aidedd.org/dnd/objets.php?cle=epee-courte" },
  { id: "r1", sourceId: "s1", sourceName: "aidedd.org", kind: "monster", name: "Goblin", url: "https://aidedd.org/dnd/monstres.php?cle=goblin" },
];

/** The catalogue read, failing on demand; every other read answers null. */
function stubReads(failing: () => boolean = () => false): void {
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    if (input === "/api/external-refs") {
      return failing()
        ? { ok: false, status: 500, json: async () => ({ message: "unavailable" }) }
        : { ok: true, status: 200, json: async () => ENTRIES };
    }
    return { ok: true, status: 200, json: async () => null };
  }));
}

const noRetry = () =>
  new QueryClient({ defaultOptions: { queries: { retry: false } } });

function openPanel(): void {
  fireEvent.click(screen.getByRole("button", { name: "Reference lookup" }));
}

/** Waits until the panel lists the catalogue (two sources carry "Goblin"). */
async function untilListed(): Promise<HTMLElement> {
  await vi.waitFor(() =>
    expect(screen.getAllByRole("link", { name: "Goblin" })).toHaveLength(2),
  );
  return screen.getByRole("dialog");
}

beforeEach(() => {
  document.documentElement.lang = "en";
  document.body.innerHTML = "";
  stubReads();
});

describe("Reference channel (external-references spec)", () => {
  it("opens from the editor toolbar and lists the catalogue", async () => {
    renderWithProviders(<ProseEditor markdown="" onChange={vi.fn()} />);
    openPanel();
    // Grouped by source then kind, alphabetically (digits sort first).
    const dialog = await untilListed();
    const groups = within(dialog)
      .getAllByRole("heading", { level: 3 })
      .map((heading) => heading.textContent);
    expect(groups).toEqual(["5e.tools", "aidedd.org"]);
    const kinds = within(dialog)
      .getAllByText(/^(item|monster)$/)
      .filter((node) => node.tagName === "P")
      .map((kind) => kind.textContent);
    expect(kinds).toEqual(["monster", "item", "monster"]);
  });

  it("filters by name fragment (accent-insensitive) and by kind", async () => {
    renderWithProviders(<ProseEditor markdown="" onChange={vi.fn()} />);
    openPanel();
    const dialog = await untilListed();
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
    await untilListed();
    fireEvent.change(within(dialog).getByLabelText("Kind"), {
      target: { value: "monster" },
    });
    expect(within(dialog).queryByRole("link", { name: "Épée courte" })).toBeNull();
    // "Goblin" lives under both sources - two links after the kind filter.
    expect(within(dialog).getAllByRole("link", { name: "Goblin" })).toHaveLength(2);
    expect(within(dialog).getByRole("link", { name: "Zombie" })).toBeDefined();
  });

  it("filters by source", async () => {
    renderWithProviders(<ProseEditor markdown="" onChange={vi.fn()} />);
    openPanel();
    const dialog = await untilListed();
    fireEvent.change(within(dialog).getByLabelText("Source"), {
      target: { value: "5e.tools" },
    });
    expect(within(dialog).getAllByRole("link")).toHaveLength(2);
    expect(within(dialog).queryByRole("link", { name: "Épée courte" })).toBeNull();
  });

  it("inserts the token at the caret from the panel's insert action", async () => {
    const onChange = vi.fn();
    renderWithProviders(<ProseEditor markdown="" onChange={onChange} />);
    openPanel();
    await untilListed();
    fireEvent.click(
      screen.getAllByRole("button", { name: "Insert $Goblin into the text" })[0]!,
    );
    // The token lands in the content (serialized $Goblin) and the
    // panel closes; the catalogue's links never enter the markdown.
    await vi.waitFor(() => {
      const emitted = onChange.mock.calls.map((call) => String(call[0]));
      expect(emitted.some((markdown) => markdown.includes("$Goblin"))).toBe(true);
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    const emitted = onChange.mock.calls.map((call) => String(call[0]));
    expect(emitted.every((markdown) => !markdown.includes("Zombie"))).toBe(true);
  });

  it("keeps a token inserted mid-word apart from its letters", async () => {
    const onChange = vi.fn();
    renderWithProviders(<ProseEditor markdown="ab cd" onChange={onChange} />);
    const pm = document.querySelector(".ProseMirror") as HTMLElement & {
      editor: { commands: { setTextSelection: (position: number) => void } };
    };
    // The caret sits between "ab" and the space.
    pm.editor.commands.setTextSelection(3);
    openPanel();
    await untilListed();
    fireEvent.click(
      screen.getAllByRole("button", { name: "Insert $Goblin into the text" })[0]!,
    );
    // Saved bare between letters, the token would reload as "Goblin cd"
    // or vanish into "ab": the editor keeps a space on both sides.
    await vi.waitFor(() => {
      const emitted = onChange.mock.calls.map((call) => String(call[0]));
      expect(emitted.at(-1)).toBe("ab $Goblin cd");
    });
  });

  it("keeps the link action insertion-free: opening an entry inserts nothing", async () => {
    const onChange = vi.fn();
    renderWithProviders(<ProseEditor markdown="" onChange={onChange} />);
    openPanel();
    await untilListed();
    fireEvent.click(screen.getAllByRole("link", { name: "Goblin" })[0]!);
    await new Promise((resolve) => setTimeout(resolve, 20));
    // Nothing from the catalogue entered the content: check the entry
    // names, never hostname substrings (CodeQL URL-sanitization rule).
    const emitted = onChange.mock.calls.map((call) => String(call[0]));
    const touched = emitted.some(
      (markdown) => markdown.includes("Goblin") || markdown.includes("Épée courte"),
    );
    expect(touched).toBe(false);
    // The panel survives: no forced close.
    expect(screen.getByRole("dialog")).toBeDefined();
  });

  it("states a failed catalogue read apart from no match, and retries", async () => {
    let failing = true;
    stubReads(() => failing);
    renderWithProviders(<ProseEditor markdown="" onChange={vi.fn()} />, {
      client: noRetry(),
    });
    openPanel();
    await vi.waitFor(() => expect(screen.getByRole("alert")).toBeDefined());
    expect(screen.getByText("The reference catalogue could not be read.")).toBeDefined();
    expect(screen.queryByText("No matching entry.")).toBeNull();
    failing = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await untilListed();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
