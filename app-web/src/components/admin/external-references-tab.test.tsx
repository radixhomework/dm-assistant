import { QueryClient } from "@tanstack/react-query";
import { act, fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ExternalReferencesTab } from "./external-references-tab.js";
import { renderWithProviders } from "../../testing/render.js";

/**
 * The External references tab (external-references spec): the sources
 * registry, the entries grouped behind collapsed per-source sections,
 * the entry dialog with its template prefill, deletion, the bulk
 * import, and the read states. The purge flows live in the companion
 * purge spec.
 */

const AIDEDD = {
  id: "s1",
  name: "aidedd.org",
  urlTemplate: "https://aidedd.org/dnd/monstres.php?cle={name}",
  enabled: true,
};
const TOOLS = { id: "s2", name: "5e.tools", urlTemplate: null, enabled: true };
const DISABLED = { id: "s3", name: "retired.example", urlTemplate: null, enabled: false };
const SOURCES = [AIDEDD, TOOLS, DISABLED];

const ENTRIES = [
  { id: "r1", sourceId: "s1", sourceName: "aidedd.org", kind: "monster", name: "Goblin", url: "https://aidedd.org/dnd/monstres.php?cle=goblin" },
  { id: "r2", sourceId: "s1", sourceName: "aidedd.org", kind: "monster", name: "Orc", url: "https://aidedd.org/dnd/monstres.php?cle=orc" },
  { id: "r3", sourceId: "s2", sourceName: "5e.tools", kind: "spell", name: "Fireball", url: "https://5e.tools/spells.html#fireball" },
];

type Captured = Array<[string, RequestInit]>;
type Route = (init: RequestInit) => Promise<Response> | Response;

const ok = (body: unknown): Response =>
  ({ ok: true, status: 200, json: async () => body }) as Response;
const fail = (message: string): Response =>
  ({ ok: false, status: 500, json: async () => ({ message }) }) as Response;

/** Routes write requests by "METHOD path"; the two list reads answer
 * the fixtures unless a "GET path" route overrides them. */
function stubApi(routes: Record<string, Route> = {}, sources = SOURCES): Captured {
  const captured: Captured = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const request = init ?? {};
    captured.push([input, request]);
    const method = (request.method ?? "GET").toUpperCase();
    const route = routes[`${method} ${input}`];
    if (route) return route(request);
    if (method === "GET" && input === "/api/admin/external-sources") return ok(sources);
    if (method === "GET" && input === "/api/external-refs") return ok(ENTRIES);
    return ok({});
  }));
  return captured;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

/** No retry delay: a failed read reaches its error state at once. */
const noRetry = () =>
  new QueryClient({ defaultOptions: { queries: { retry: false } } });

async function renderTab(): Promise<void> {
  renderWithProviders(<ExternalReferencesTab />, { client: noRetry() });
  // The registry is up once its one disabled source shows an Enable button.
  await vi.waitFor(() => expect(screen.getByRole("button", { name: "Enable" })).toBeDefined());
}

function entryRow(name: string): HTMLElement {
  return screen.getByRole("link", { name }).closest("li") as HTMLElement;
}

beforeEach(() => {
  document.documentElement.lang = "en";
  document.body.innerHTML = "";
});

describe("ExternalReferencesTab — registry and catalogue", () => {
  it("lists the registry and one collapsed group per source", async () => {
    stubApi();
    await renderTab();
    // The disabled source is listed, marked by its Enable toggle.
    expect(screen.getByRole("button", { name: "Enable" })).toBeDefined();
    // Closed by default: a big import never renders as a wall of rows.
    const groups = [...document.querySelectorAll("details")];
    expect(groups).toHaveLength(2);
    expect(groups.every((element) => !element.open)).toBe(true);
    for (const element of groups) element.open = true;
    expect(screen.getByRole("link", { name: "Goblin" }).getAttribute("href")).toBe(
      "https://aidedd.org/dnd/monstres.php?cle=goblin",
    );
    expect(screen.getByRole("link", { name: "Fireball" })).toBeDefined();
  });

  it("creates a source with its URL template through the dialog", async () => {
    const captured = stubApi();
    await renderTab();
    fireEvent.click(screen.getByRole("button", { name: "New source" }));
    fireEvent.change(screen.getByLabelText("Source name"), { target: { value: "5e.tools" } });
    fireEvent.change(screen.getByLabelText(/URL template/), {
      target: { value: "https://5e.tools/search.html?q={name}" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const post = captured.find(
      ([path, init]) => path === "/api/admin/external-sources" && init.method === "POST",
    );
    expect(JSON.parse(String(post?.[1].body))).toEqual({
      name: "5e.tools",
      urlTemplate: "https://5e.tools/search.html?q={name}",
    });
  });

  it("reports the state a toggle brings, not the one it replaces", async () => {
    const captured = stubApi();
    await renderTab();
    // Two enabled sources carry a Disable button, in registry order.
    const disableTools = screen.getAllByRole("button", { name: "Disable" })[1]!;
    fireEvent.click(disableTools);
    await vi.waitFor(() =>
      expect(
        screen.getByText("5e.tools is disabled — its entries are hidden until it is re-enabled."),
      ).toBeDefined(),
    );
    const patch = captured.find(
      ([path, init]) => path === `/api/admin/external-sources/${TOOLS.id}` && init.method === "PATCH",
    );
    expect(JSON.parse(String(patch?.[1].body))).toEqual({ enabled: false });
    fireEvent.click(screen.getByRole("button", { name: "Enable" }));
    await vi.waitFor(() =>
      expect(screen.getByText("retired.example is back — its entries show again.")).toBeDefined(),
    );
  });

  it("tells a failed read apart from an empty catalogue, and retries", async () => {
    let failing = true;
    stubApi({
      "GET /api/admin/external-sources": () => (failing ? fail("unavailable") : ok(SOURCES)),
      "GET /api/external-refs": () => (failing ? fail("unavailable") : ok([])),
    });
    renderWithProviders(<ExternalReferencesTab />, { client: noRetry() });
    await vi.waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(2));
    expect(screen.getByText("The reference sources could not be loaded.")).toBeDefined();
    expect(screen.getByText("The entries could not be loaded.")).toBeDefined();
    // A failed read never reads as "nothing to show".
    expect(screen.queryByText(/No entry yet/)).toBeNull();
    failing = false;
    for (const retry of screen.getAllByRole("button", { name: "Retry" })) {
      fireEvent.click(retry);
    }
    await vi.waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(screen.getByText(/No entry yet/)).toBeDefined();
  });
});

describe("ExternalReferencesTab — entry dialog", () => {
  it("creates an entry with the URL prefilled from the source's template", async () => {
    const captured = stubApi();
    await renderTab();
    fireEvent.click(screen.getByRole("button", { name: "New entry" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Gobelin" } });
    fireEvent.change(screen.getByLabelText("Kind"), { target: { value: "Monster" } });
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

  it("defaults a new entry to the first enabled source and requires one", async () => {
    stubApi({}, [DISABLED, AIDEDD, TOOLS]);
    await renderTab();
    fireEvent.click(screen.getByRole("button", { name: "New entry" }));
    const select = screen.getByLabelText("Source") as HTMLSelectElement;
    // A disabled source is neither the default nor an option.
    expect(select.value).toBe(AIDEDD.id);
    expect(select.required).toBe(true);
    expect([...select.options].map((option) => option.value)).toEqual(["", AIDEDD.id, TOOLS.id]);
  });

  it("clears the generated URL when nothing can prefill it, never a typed one", async () => {
    stubApi();
    await renderTab();
    fireEvent.click(screen.getByRole("button", { name: "New entry" }));
    const url = () => screen.getByLabelText(/Prefilled from/) as HTMLInputElement;
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Gobelin" } });
    expect(url().value).toBe("https://aidedd.org/dnd/monstres.php?cle=Gobelin");
    // A source without template: the generated link must not survive
    // under another source's name.
    fireEvent.change(screen.getByLabelText("Source"), { target: { value: TOOLS.id } });
    expect(url().value).toBe("");
    fireEvent.change(screen.getByLabelText("Source"), { target: { value: AIDEDD.id } });
    expect(url().value).toBe("https://aidedd.org/dnd/monstres.php?cle=Gobelin");
    // An emptied name leaves nothing to substitute.
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "" } });
    expect(url().value).toBe("");
    // A URL the administrator typed is theirs: switching keeps it.
    fireEvent.change(screen.getByLabelText(/Prefilled from/), {
      target: { value: "https://custom.example/orc" },
    });
    fireEvent.change(screen.getByLabelText("Source"), { target: { value: TOOLS.id } });
    expect(url().value).toBe("https://custom.example/orc");
  });

  it("edits an entry without touching its source", async () => {
    const captured = stubApi();
    await renderTab();
    document.querySelector("details")!.open = true;
    fireEvent.click(within(entryRow("Goblin")).getByRole("button", { name: "Edit entry" }));
    expect((screen.getByLabelText("Source") as HTMLSelectElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Gobelin gris" } });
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

  it("lets a late save close only the dialog that submitted it", async () => {
    const pending = deferred<Response>();
    stubApi({ "POST /api/admin/external-sources": () => pending.promise });
    await renderTab();
    fireEvent.click(screen.getByRole("button", { name: "New source" }));
    fireEvent.change(screen.getByLabelText("Source name"), { target: { value: "Première" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    // The administrator dismisses the pending dialog and starts over.
    fireEvent.keyDown(document, { key: "Escape" });
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "New source" }));
    fireEvent.change(screen.getByLabelText("Source name"), { target: { value: "Deuxième" } });
    // The earlier save completes now.
    await act(async () => {
      pending.resolve(ok({ id: "s9", name: "Première", urlTemplate: null, enabled: true }));
    });
    // The new draft survives, open and intact.
    expect(screen.getByRole("dialog")).toBeDefined();
    expect((screen.getByLabelText("Source name") as HTMLInputElement).value).toBe("Deuxième");
  });

  it("states a late failure on the page, never inside the draft opened meanwhile", async () => {
    const pending = deferred<Response>();
    stubApi({ "POST /api/admin/external-sources": () => pending.promise });
    await renderTab();
    fireEvent.click(screen.getByRole("button", { name: "New source" }));
    fireEvent.change(screen.getByLabelText("Source name"), { target: { value: "Première" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    fireEvent.keyDown(document, { key: "Escape" });
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "New source" }));
    fireEvent.change(screen.getByLabelText("Source name"), { target: { value: "Deuxième" } });
    // The earlier save fails now: the error is not this draft's.
    await act(async () => {
      pending.resolve(fail("name already taken"));
    });
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.queryByText("name already taken")).toBeNull();
    // It waits on the page until the draft is dismissed.
    await vi.waitFor(() => expect(screen.getByText("name already taken")).toBeDefined());
    fireEvent.keyDown(document, { key: "Escape" });
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByText("name already taken")).toBeDefined();
  });

  it("states a failure that arrives after its dialog was dismissed on the page", async () => {
    const pending = deferred<Response>();
    stubApi({ "POST /api/admin/external-sources": () => pending.promise });
    await renderTab();
    fireEvent.click(screen.getByRole("button", { name: "New source" }));
    fireEvent.change(screen.getByLabelText("Source name"), { target: { value: "Première" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    fireEvent.keyDown(document, { key: "Escape" });
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // The failure arrives while no dialog is open: the page states it.
    await act(async () => {
      pending.resolve(fail("name already taken"));
    });
    await vi.waitFor(() => expect(screen.getByText("name already taken")).toBeDefined());
    // And the next dialog does not inherit it.
    fireEvent.click(screen.getByRole("button", { name: "New source" }));
    expect(within(screen.getByRole("dialog")).queryByText("name already taken")).toBeNull();
  });

  it("states a failure inside the dialog that submitted, while it stays open", async () => {
    stubApi({ "POST /api/admin/external-sources": () => fail("name already taken") });
    await renderTab();
    fireEvent.click(screen.getByRole("button", { name: "New source" }));
    fireEvent.change(screen.getByLabelText("Source name"), { target: { value: "Doublon" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await vi.waitFor(() =>
      expect(within(screen.getByRole("dialog")).getByText("name already taken")).toBeDefined(),
    );
  });
});

describe("ExternalReferencesTab — deletion and import", () => {
  function openDelete(name: string): void {
    document.querySelector("details")!.open = true;
    fireEvent.click(within(entryRow(name)).getByRole("button", { name: "Delete" }));
  }

  it("deletes an entry through the confirmation dialog", async () => {
    const captured = stubApi();
    await renderTab();
    openDelete("Goblin");
    expect(screen.getByText(/Delete the entry « Goblin »/)).toBeDefined();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      captured.find(
        ([path, init]) => path === "/api/admin/external-refs/r1" && init.method === "DELETE",
      ),
    ).toBeDefined();
  });

  it("states a failed deletion inside the dialog and clears it on cancel", async () => {
    stubApi({ "DELETE /api/admin/external-refs/r1": () => fail("removal refused") });
    await renderTab();
    openDelete("Goblin");
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete" }));
    // The dialog stays open and says why the entry is still there.
    await vi.waitFor(() =>
      expect(within(screen.getByRole("dialog")).getByText("removal refused")).toBeDefined(),
    );
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText("removal refused")).toBeNull();
  });

  it("imports a JSON file for the chosen source and shows the report", async () => {
    const pending = deferred<Response>();
    const captured = stubApi({
      "POST /api/admin/external-refs/import": () => pending.promise,
    });
    await renderTab();
    fireEvent.change(screen.getByLabelText("Target source"), { target: { value: TOOLS.id } });
    fireEvent.change(screen.getByLabelText("Choose a JSON file"), {
      target: {
        files: [
          new File(
            [JSON.stringify([{ kind: "monster", name: "Goblin", url: "https://5e.tools/b" }])],
            "refs.json",
            { type: "application/json" },
          ),
        ],
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Import" }));
    // While the file travels, its source and the file picker hold
    // still: the report must land beside what produced it.
    const target = screen.getByLabelText("Target source") as HTMLSelectElement;
    const file = screen.getByLabelText("Choose a JSON file") as HTMLInputElement;
    await vi.waitFor(() => expect(target.disabled && file.disabled).toBe(true));
    await act(async () => {
      pending.resolve(
        ok({
          created: [],
          updated: [{ kind: "monster", name: "Goblin", url: "https://5e.tools/bestiary.html#goblin" }],
          skipped: [{ name: "Worg", reason: "invalid_entry" }],
        }),
      );
    });
    await vi.waitFor(() => expect(screen.getByText(/Updated: 1 — Goblin/)).toBeDefined());
    expect(screen.getByText(/Skipped: 1 — Worg/)).toBeDefined();
    expect(target.disabled).toBe(false);
    expect(file.disabled).toBe(false);
    const multipart = captured.find(([path]) => path === "/api/admin/external-refs/import");
    const form = multipart?.[1].body as FormData;
    expect((form.get("file") as File).name).toBe("refs.json");
    expect(form.get("sourceId")).toBe(TOOLS.id);
  });

  it("says it when an import lands in a disabled source, whose entries stay hidden", async () => {
    const aide = { kind: "spell", name: "Aide", url: "https://x.example/aide" };
    stubApi({ "POST /api/admin/external-refs/import": () => ok({ created: [aide], updated: [], skipped: [] }) });
    await renderTab();
    // The picker names the disabled source as such, and the entries
    // list says it leaves out the entries of such sources.
    const picker = screen.getByLabelText("Target source") as HTMLSelectElement;
    expect(
      [...picker.options].find((option) => option.value === DISABLED.id)?.textContent,
    ).toBe("retired.example — disabled");
    expect(
      screen.getByText(
        "Entries of a disabled source are not listed here — enable their source to see them.",
      ),
    ).toBeDefined();
    fireEvent.change(picker, { target: { value: DISABLED.id } });
    fireEvent.change(screen.getByLabelText("Choose a JSON file"), {
      target: { files: [new File([JSON.stringify([aide])], "refs.json", { type: "application/json" })] },
    });
    fireEvent.click(screen.getByRole("button", { name: "Import" }));
    await vi.waitFor(() => expect(screen.getByText(/Created: 1 — Aide/)).toBeDefined());
    // The success report does not leave the empty list below a surprise.
    expect(
      screen.getByText(
        "« retired.example » is disabled: its entries stay hidden from the lists, the reference panel and the badges until you enable it.",
      ),
    ).toBeDefined();
  });

  it("says nothing about disabled sources when every source is enabled", async () => {
    stubApi({}, [AIDEDD, TOOLS]);
    renderWithProviders(<ExternalReferencesTab />, { client: noRetry() });
    await vi.waitFor(() =>
      expect(screen.getAllByRole("button", { name: "Disable" })).toHaveLength(2),
    );
    expect(screen.queryByText(/not listed here/)).toBeNull();
    const picker = screen.getByLabelText("Target source") as HTMLSelectElement;
    expect([...picker.options].map((option) => option.textContent)).toEqual([
      "—",
      "aidedd.org",
      "5e.tools",
    ]);
  });
});
