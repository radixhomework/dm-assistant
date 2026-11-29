import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import { ExternalReferencesTab } from "./external-references-tab.js";
import { renderWithProviders } from "../../testing/render.js";

const AIDEDD = {
  id: "s1",
  name: "aidedd.org",
  urlTemplate: "https://aidedd.org/dnd/monstres.php?cle={name}",
  enabled: true,
};
const TOOLS = { id: "s2", name: "5e.tools", urlTemplate: null, enabled: true };
const DISABLED = {
  id: "s3",
  name: "retired.example",
  urlTemplate: null,
  enabled: false,
};

const ENTRIES = [
  {
    id: "r1",
    sourceId: "s1",
    sourceName: "aidedd.org",
    kind: "monster",
    name: "Goblin",
    url: "https://aidedd.org/dnd/monstres.php?cle=goblin",
  },
  {
    id: "r2",
    sourceId: "s1",
    sourceName: "aidedd.org",
    kind: "monster",
    name: "Orc",
    url: "https://aidedd.org/dnd/monstres.php?cle=orc",
  },
  {
    id: "r3",
    sourceId: "s2",
    sourceName: "5e.tools",
    kind: "spell",
    name: "Fireball",
    url: "https://5e.tools/spells.html#fireball",
  },
];

function mockApi() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      if (input === "/api/admin/external-sources") {
        return { ok: true, json: async () => [AIDEDD, TOOLS, DISABLED] };
      }
      if (input === "/api/external-refs") {
        return { ok: true, json: async () => ENTRIES };
      }
      return { ok: true, json: async () => ({}) };
    }),
  );
}

describe("ExternalReferencesTab (external-references spec)", () => {
  beforeEach(() => {
    document.documentElement.lang = "en";
    document.body.innerHTML = "";
  });

  it("lists the registry and the catalogue grouped by source then kind", async () => {
    mockApi();
    renderWithProviders(<ExternalReferencesTab />);
    await vi.waitFor(() => expect(screen.getByText("Goblin")).toBeDefined());
    // Sources list — including the disabled one, marked by its Enable
    // toggle (the import select shows plain names only).
    expect(screen.getAllByText("retired.example").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole("button", { name: "Enable" })).toBeDefined();
    // Grouped entries: one collapsible <details> per source, closed by
    // default so a big import never renders as a wall of rows.
    const groups = [...document.querySelectorAll("details")] as HTMLDetailsElement[];
    expect(groups.length).toBe(2);
    expect(groups.every((element) => !element.open)).toBe(true);
    for (const element of groups) element.open = true;
    const goblin = screen.getByRole("link", { name: "Goblin" });
    expect(goblin.getAttribute("href")).toBe(
      "https://aidedd.org/dnd/monstres.php?cle=goblin",
    );
    expect(screen.getByRole("link", { name: "Orc" })).toBeDefined();
    expect(screen.getByRole("link", { name: "Fireball" })).toBeDefined();
    expect(screen.getAllByText("monster").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("spell").length).toBeGreaterThanOrEqual(1);
  });

  it("creates a source with its URL template through the dialog", async () => {
    const captured: Array<[string, RequestInit]> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        captured.push([input, init ?? {}]);
        if (input === "/api/admin/external-sources") {
          return { ok: true, json: async () => [AIDEDD, TOOLS, DISABLED] };
        }
        if (input === "/api/external-refs") {
          return { ok: true, json: async () => ENTRIES };
        }
        return { ok: true, json: async () => ({}) };
      }),
    );
    renderWithProviders(<ExternalReferencesTab />);
    await vi.waitFor(() => expect(screen.getByText("Goblin")).toBeDefined());
    fireEvent.click(screen.getByRole("button", { name: "New source" }));
    expect(screen.getByRole("dialog")).toBeDefined();
    fireEvent.change(screen.getByLabelText("Source name"), {
      target: { value: "5e.tools" },
    });
    fireEvent.change(screen.getByLabelText(/URL template/), {
      target: { value: "https://5e.tools/search.html?q={name}" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const post = captured.find(
      ([path, init]) =>
        path === "/api/admin/external-sources" && init.method === "POST",
    );
    expect(JSON.parse(String(post?.[1].body))).toEqual({
      name: "5e.tools",
      urlTemplate: "https://5e.tools/search.html?q={name}",
    });
  });

  it("creates an entry with the URL prefilled from the source's template", async () => {
    const captured: Array<[string, RequestInit]> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        captured.push([input, init ?? {}]);
        if (input === "/api/admin/external-sources") {
          return { ok: true, json: async () => [AIDEDD, TOOLS, DISABLED] };
        }
        if (input === "/api/external-refs") {
          return { ok: true, json: async () => ENTRIES };
        }
        return { ok: true, json: async () => ({}) };
      }),
    );
    renderWithProviders(<ExternalReferencesTab />);
    await vi.waitFor(() => expect(screen.getByText("Goblin")).toBeDefined());
    fireEvent.click(screen.getByRole("button", { name: "New entry" }));
    expect(screen.getByRole("dialog")).toBeDefined();
    // The first enabled source is preselected; typing the name resolves
    // the template verbatim ("Gobelin" — the DM adjusts to the slug).
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Gobelin" },
    });
    const url = screen.getByLabelText(/Prefilled from/) as HTMLInputElement;
    expect(url.value).toBe("https://aidedd.org/dnd/monstres.php?cle=Gobelin");
    fireEvent.change(screen.getByLabelText("Kind"), {
      target: { value: "Monster" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const post = captured.find(
      ([path, init]) => path === "/api/admin/external-refs" && init.method === "POST",
    );
    expect(JSON.parse(String(post?.[1].body))).toEqual({
      sourceId: "s1",
      kind: "Monster",
      name: "Gobelin",
      url: "https://aidedd.org/dnd/monstres.php?cle=Gobelin",
    });
  });

  it("edits an entry without touching its source", async () => {
    const captured: Array<[string, RequestInit]> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        captured.push([input, init ?? {}]);
        if (input === "/api/admin/external-sources") {
          return { ok: true, json: async () => [AIDEDD, TOOLS, DISABLED] };
        }
        if (input === "/api/external-refs") {
          return { ok: true, json: async () => ENTRIES };
        }
        return { ok: true, json: async () => ({}) };
      }),
    );
    renderWithProviders(<ExternalReferencesTab />);
    await vi.waitFor(() => expect(screen.getByText("Goblin")).toBeDefined());
    // Scope to the Goblin row: source rows carry their own Edit buttons.
    const goblinRow = screen.getByRole("link", { name: "Goblin" }).closest("li");
    fireEvent.click(
      within(goblinRow as HTMLElement).getByRole("button", { name: "Edit entry" }),
    );
    expect(screen.getByRole("dialog")).toBeDefined();
    // The source select is disabled in edit mode: an entry never moves
    // between sources.
    const sourceSelect = screen.getByLabelText("Source") as HTMLSelectElement;
    expect(sourceSelect.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Gobelin gris" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const patch = captured.find(
      ([path, init]) => path === "/api/admin/external-refs/r1" && init.method === "PATCH",
    );
    expect(JSON.parse(String(patch?.[1].body))).toEqual({
      kind: "monster",
      name: "Gobelin gris",
      url: "https://aidedd.org/dnd/monstres.php?cle=goblin",
    });
  });

  it("deletes an entry through the confirmation dialog", async () => {
    const captured: Array<[string, RequestInit]> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        captured.push([input, init ?? {}]);
        if (input === "/api/admin/external-sources") {
          return { ok: true, json: async () => [AIDEDD, TOOLS, DISABLED] };
        }
        if (input === "/api/external-refs") {
          return { ok: true, json: async () => ENTRIES };
        }
        return { ok: true, json: async () => ({}) };
      }),
    );
    renderWithProviders(<ExternalReferencesTab />);
    await vi.waitFor(() => expect(screen.getByText("Goblin")).toBeDefined());
    const goblinRow = screen.getByRole("link", { name: "Goblin" }).closest("li");
    fireEvent.click(
      within(goblinRow as HTMLElement).getByRole("button", { name: "Delete" }),
    );
    expect(screen.getByRole("dialog")).toBeDefined();
    expect(screen.getByText(/Delete the entry « Goblin »/)).toBeDefined();
    // The dialog's confirm button carries the same label as the row
    // buttons — scope to the dialog.
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Delete" }),
    );
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const del = captured.find(
      ([path, init]) =>
        path === "/api/admin/external-refs/r1" && init.method === "DELETE",
    );
    expect(del).toBeDefined();
  });

  it("imports a JSON file for the chosen source and shows the report", async () => {
    const captured: Array<[string, RequestInit]> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        captured.push([input, init ?? {}]);
        if (input === "/api/admin/external-refs/import") {
          return {
            ok: true,
            json: async () => ({
              created: [],
              updated: [
                {
                  kind: "monster",
                  name: "Goblin",
                  url: "https://5e.tools/bestiary.html#goblin",
                },
              ],
              skipped: [{ name: "Worg", reason: "invalid_entry" }],
            }),
          };
        }
        if (input === "/api/admin/external-sources") {
          return { ok: true, json: async () => [AIDEDD, TOOLS, DISABLED] };
        }
        if (input === "/api/external-refs") {
          return { ok: true, json: async () => ENTRIES };
        }
        return { ok: true, json: async () => ({}) };
      }),
    );
    renderWithProviders(<ExternalReferencesTab />);
    await vi.waitFor(() => expect(screen.getByText("Goblin")).toBeDefined());
    fireEvent.change(screen.getByLabelText("Target source"), {
      target: { value: "s2" },
    });
    fireEvent.change(screen.getByLabelText("Choose a JSON file"), {
      target: {
        files: [
          new File(
            [
              JSON.stringify([
                {
                  kind: "monster",
                  name: "Goblin",
                  url: "https://5e.tools/bestiary.html#goblin",
                },
              ]),
            ],
            "refs.json",
            { type: "application/json" },
          ),
        ],
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Import" }));
    await vi.waitFor(() =>
      expect(screen.getByText(/Updated: 1 — Goblin/)).toBeDefined(),
    );
    expect(screen.getByText(/Skipped: 1 — Worg/)).toBeDefined();
    const multipart = captured.find(
      ([path]) => path === "/api/admin/external-refs/import",
    );
    expect(multipart).toBeDefined();
    const form = multipart?.[1].body as FormData;
    expect(form).toBeInstanceOf(FormData);
    const file = form.get("file") as File;
    expect(file?.name).toBe("refs.json");
    expect(form.get("sourceId")).toBe("s2");
  });

  it("purges a source's entries after preview, selection and confirm", async () => {
    const captured: Array<[string, RequestInit]> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        captured.push([input, init ?? {}]);
        if (input === "/api/admin/external-refs/purge?sourceId=s2") {
          return {
            ok: true,
            json: async () => [
              {
                id: "r3",
                sourceId: "s2",
                sourceName: "5e.tools",
                kind: "spell",
                name: "Fireball",
                url: "https://5e.tools/spells.html#fireball",
              },
            ],
          };
        }
        if (input === "/api/admin/external-refs/purge") {
          return {
            ok: true,
            json: async () => ({ deleted: 1, removed: [{ kind: "spell", name: "Fireball" }] }),
          };
        }
        if (input === "/api/admin/external-sources") {
          return { ok: true, json: async () => [AIDEDD, TOOLS, DISABLED] };
        }
        if (input === "/api/external-refs") {
          return { ok: true, json: async () => ENTRIES };
        }
        return { ok: true, json: async () => ({}) };
      }),
    );
    renderWithProviders(<ExternalReferencesTab />);
    await vi.waitFor(() => expect(screen.getByText("Goblin")).toBeDefined());
    fireEvent.change(screen.getByLabelText("Purge source"), {
      target: { value: "s2" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    await vi.waitFor(() =>
      expect(screen.getByRole("checkbox", { name: "Select all" })).toBeDefined(),
    );
    // The preview lists the source's entries, pre-checked.
    expect(screen.getByRole("checkbox", { name: "Fireball" })).toBeDefined();
    // The confirm() dialog blocks until accepted.
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Delete selected" }));
    confirmSpy.mockRestore();
    await vi.waitFor(() =>
      expect(screen.getByText("1 deleted.")).toBeDefined(),
    );
    const post = captured.find(
      ([path, init]) => path === "/api/admin/external-refs/purge" && init.method === "POST",
    );
    expect(JSON.parse(String(post?.[1].body))).toEqual({ sourceId: "s2", ids: ["r3"] });
  });
});
