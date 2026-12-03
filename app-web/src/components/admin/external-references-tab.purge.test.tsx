import { QueryClient } from "@tanstack/react-query";
import { act, fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ExternalReferencesTab } from "./external-references-tab.js";
import { renderWithProviders } from "../../testing/render.js";

/**
 * The source-scoped purge of the External references tab (mirrors the
 * imported-catalog purge): preview of one source's entries, per-entry
 * selection with select-all, a confirmation that gates the request,
 * and a report built from what the server removed.
 */

const AIDEDD = { id: "s1", name: "aidedd.org", urlTemplate: null, enabled: true };
const TOOLS = { id: "s2", name: "5e.tools", urlTemplate: null, enabled: true };

const PREVIEW_AIDEDD = [
  { id: "r1", sourceId: "s1", sourceName: "aidedd.org", kind: "monster", name: "Goblin", url: "https://aidedd.org/goblin" },
  { id: "r2", sourceId: "s1", sourceName: "aidedd.org", kind: "monster", name: "Orc", url: "https://aidedd.org/orc" },
];
const PREVIEW_TOOLS = [
  { id: "r3", sourceId: "s2", sourceName: "5e.tools", kind: "spell", name: "Fireball", url: "https://5e.tools/fireball" },
];

type Captured = Array<[string, RequestInit]>;
type Route = (init: RequestInit) => Promise<Response> | Response;

const ok = (body: unknown): Response =>
  ({ ok: true, status: 200, json: async () => body }) as Response;
const fail = (message: string): Response =>
  ({ ok: false, status: 500, json: async () => ({ message }) }) as Response;

function stubApi(routes: Record<string, Route>): Captured {
  const captured: Captured = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const request = init ?? {};
    captured.push([input, request]);
    const method = (request.method ?? "GET").toUpperCase();
    const route = routes[`${method} ${input}`];
    if (route) return route(request);
    if (method === "GET" && input === "/api/admin/external-sources") {
      return ok([AIDEDD, TOOLS]);
    }
    return ok([]);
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

const PURGE_PATH = "/api/admin/external-refs/purge";
const PREVIEW_PATH = `${PURGE_PATH}?sourceId=`;
const PURGE_PREVIEW_TOOLS = `GET ${PREVIEW_PATH}s2`;
const PURGE_PREVIEW_AIDEDD = `GET ${PREVIEW_PATH}s1`;
const PURGE_CONFIRM = `POST ${PURGE_PATH}`;
const purgePost = (captured: Captured) =>
  captured.find(([path, init]) => path === PURGE_PATH && init.method === "POST");

beforeEach(() => {
  document.documentElement.lang = "en";
  document.body.innerHTML = "";
});

async function renderPurge(): Promise<void> {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  renderWithProviders(<ExternalReferencesTab />, { client });
  // The purge picker only fills once the registry has loaded.
  await vi.waitFor(() =>
    expect(screen.getAllByRole("button", { name: "Disable" })).toHaveLength(2),
  );
}

function pick(sourceId: string): void {
  fireEvent.change(screen.getByLabelText("Purge source"), { target: { value: sourceId } });
}

const deleteButton = () => screen.getByRole("button", { name: "Delete selected" });

describe("ExternalReferencesTab — purge", () => {
  it("deletes nothing until the administrator confirms, then the previewed entries", async () => {
    const captured = stubApi({
      [PURGE_PREVIEW_TOOLS]: () => ok(PREVIEW_TOOLS),
      [PURGE_CONFIRM]: () =>
        ok({ deleted: 1, removed: [{ kind: "spell", name: "Fireball" }] }),
    });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await renderPurge();
    pick(TOOLS.id);
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    // The preview lists the source's entries, checked by default.
    await vi.waitFor(() => expect(screen.getByRole("checkbox", { name: "Fireball" })).toBeDefined());
    fireEvent.click(deleteButton());
    // Declining the prompt sends nothing and keeps the preview.
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledWith(
      "Delete 1 entry(ies) of « 5e.tools »? This cannot be undone.",
    );
    expect(purgePost(captured)).toBeUndefined();
    expect(screen.getByRole("checkbox", { name: "Fireball" })).toBeDefined();
    confirm.mockReturnValue(true);
    fireEvent.click(deleteButton());
    // The report lists what the server removed, not what was ticked.
    await vi.waitFor(() => expect(screen.getByText(/1 deleted\./)).toBeDefined());
    expect(screen.getByText(/Removed: spell \/ Fireball/)).toBeDefined();
    expect(screen.queryByRole("checkbox", { name: "Fireball" })).toBeNull();
    const post = purgePost(captured);
    expect(JSON.parse(String(post?.[1].body))).toEqual({ sourceId: TOOLS.id, ids: ["r3"] });
    confirm.mockRestore();
  });

  it("lets select-all drop and restore the whole selection", async () => {
    stubApi({ [PURGE_PREVIEW_AIDEDD]: () => ok(PREVIEW_AIDEDD) });
    await renderPurge();
    pick(AIDEDD.id);
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    await vi.waitFor(() => expect(screen.getByRole("checkbox", { name: "Orc" })).toBeDefined());
    fireEvent.click(screen.getByRole("checkbox", { name: "Select all" }));
    const goblin = screen.getByRole("checkbox", { name: "Goblin" }) as HTMLInputElement;
    expect(goblin.checked).toBe(false);
    // Nothing selected: the confirmation is out of reach.
    expect(deleteButton().hasAttribute("disabled")).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: "Select all" }));
    expect(goblin.checked).toBe(true);
    expect(deleteButton().hasAttribute("disabled")).toBe(false);
  });

  it("drops a preview that arrives after the picker moved on", async () => {
    const pending = deferred<Response>();
    const captured = stubApi({
      [PURGE_PREVIEW_AIDEDD]: () => pending.promise,
      [PURGE_PREVIEW_TOOLS]: () => ok(PREVIEW_TOOLS),
      [PURGE_CONFIRM]: () =>
        ok({ deleted: 1, removed: [{ kind: "spell", name: "Fireball" }] }),
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    await renderPurge();
    pick(AIDEDD.id);
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    // The picker moves to another source while the request is pending.
    pick(TOOLS.id);
    await act(async () => {
      pending.resolve(ok(PREVIEW_AIDEDD));
    });
    // The late answer never shows one source's entries under the other.
    expect(screen.queryByRole("checkbox", { name: "Goblin" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete selected" })).toBeNull();
    // The freshly picked source previews and purges normally.
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    await vi.waitFor(() =>
      expect(screen.getByRole("checkbox", { name: "Fireball" })).toBeDefined(),
    );
    fireEvent.click(deleteButton());
    await vi.waitFor(() => expect(screen.getByText(/1 deleted\./)).toBeDefined());
    expect(JSON.parse(String(purgePost(captured)?.[1].body))).toEqual({
      sourceId: TOOLS.id,
      ids: ["r3"],
    });
  });

  it("states an empty source and keeps the confirmation away", async () => {
    stubApi({ [PURGE_PREVIEW_TOOLS]: () => ok([]) });
    await renderPurge();
    pick(TOOLS.id);
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    await vi.waitFor(() => expect(screen.getByText("No entry carries this source.")).toBeDefined());
    expect(screen.queryByRole("button", { name: "Delete selected" })).toBeNull();
  });

  it("states a failed confirmation and keeps the selection", async () => {
    stubApi({
      [PURGE_PREVIEW_TOOLS]: () => ok(PREVIEW_TOOLS),
      [PURGE_CONFIRM]: () => fail("purge refused"),
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    await renderPurge();
    pick(TOOLS.id);
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    await vi.waitFor(() => expect(screen.getByRole("checkbox", { name: "Fireball" })).toBeDefined());
    fireEvent.click(deleteButton());
    await vi.waitFor(() => expect(screen.getByText("purge refused")).toBeDefined());
    // The preview stays: the administrator can retry or reconsider.
    expect(screen.getByRole("checkbox", { name: "Fireball" })).toBeDefined();
  });
});
