import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { QueryClient } from "@tanstack/react-query";
import { ImportCatalogsTab } from "./import-catalogs-tab.js";
import { renderWithProviders } from "../../testing/render.js";

const SOURCE_ID = "00000000-0000-4000-8000-00000000000a";

function clientWithStalledRecordRefresh() {
  const client = new QueryClient();
  const invalidate = client.invalidateQueries.bind(client);
  vi.spyOn(client, "invalidateQueries").mockImplementation((filters, options) =>
    filters?.queryKey?.[0] === "records-all"
      ? new Promise<void>(() => undefined)
      : invalidate(filters, options),
  );
  client.setQueryData(["gaps"], { markerCount: 2 });
  return client;
}

/** The dataset the preview scenarios run on: one new element, one
 * same-source overwrite (pre-checked), one cross-source conflict, one
 * invalid element. */
const PREVIEW_ITEMS = [
  { slug: "new-thing", title: "New thing", status: "new" },
  {
    slug: "same-source",
    title: "Same source (v2)",
    status: "overwrite",
    preChecked: true,
    existingTitle: "Same source",
    existingSourceName: "Open5e (SRD 5.2)",
  },
  {
    slug: "cross-source",
    title: "Cross source",
    status: "conflict",
    preChecked: false,
    existingTitle: "Cross source (held)",
    existingSourceName: "Internal",
  },
  { slug: "", title: "", status: "skipped", reason: "invalid_element" },
];

describe("ImportCatalogsTab", () => {
  beforeEach(() => {
    document.documentElement.lang = "en";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input === "/api/sources") {
          return {
            ok: true,
            json: async () => [
              { id: "s0", name: "Internal", attribution: null, internal: true, disabled: false },
              { id: SOURCE_ID, name: "Open5e (SRD 5.2)", attribution: null, internal: false, disabled: false },
            ],
          };
        }
        if (typeof input === "string" && input.startsWith("/api/admin/catalogs/import/preview") && init?.method === "POST") {
          return {
            ok: true,
            json: async () => ({ items: PREVIEW_ITEMS }),
          };
        }
        if (typeof input === "string" && input.startsWith("/api/admin/catalogs/import/confirm") && init?.method === "POST") {
          return {
            ok: true,
            json: async () => ({
              created: 1,
              updated: 2,
              skipped: [{ slug: "", title: "", reason: "invalid_element" }],
            }),
          };
        }
        return { ok: true, json: async () => ({}) };
      }),
    );
  });

  async function openPreview(client?: QueryClient): Promise<void> {
    renderWithProviders(<ImportCatalogsTab />, { client });
    // Both sections (import and purge) carry a Target catalog label.
    await vi.waitFor(() =>
      expect(screen.getAllByText("Target catalog").length).toBeGreaterThanOrEqual(2),
    );
    // The source options load asynchronously — wait before selecting
    // (the option appears in the import and the purge selects).
    await vi.waitFor(() =>
      expect(screen.getAllByRole("option", { name: "Open5e (SRD 5.2)" }).length).toBeGreaterThanOrEqual(2),
    );
    const sourceSelect = screen.getAllByRole("combobox")[1];
    fireEvent.change(sourceSelect, { target: { value: SOURCE_ID } });
    // File-only origin: attach the dataset to the hidden input (jsdom
    // accepts a defined File through the files property).
    const fileInput = screen.getByLabelText("Choose a JSON file");
    Object.defineProperty(fileInput, "files", {
      value: [new File([JSON.stringify([{ key: "a", name: "A", desc: "x" }])], "dataset.json", { type: "application/json" })],
    });
    fireEvent.change(fileInput);
    await vi.waitFor(() => expect(screen.getByText("dataset.json")).toBeDefined());
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    await vi.waitFor(() =>
      expect(screen.getByText("New thing")).toBeDefined(),
    );
  }

  it("lists the target catalogs alphabetically by label (DM issue #44)", async () => {
    renderWithProviders(<ImportCatalogsTab />);
    // The import and the purge sections each carry a Target catalog select.
    await vi.waitFor(() =>
      expect(screen.getAllByRole("option", { name: "Classes" }).length).toBeGreaterThanOrEqual(2),
    );
    const catalogSelects = [...document.querySelectorAll("select")].filter((select) =>
      select.querySelector('option[value="classes"]'),
    );
    expect(catalogSelects).toHaveLength(2);
    const labels = [...catalogSelects[0].options]
      .filter((option) => option.value !== "")
      .map((option) => option.textContent);
    // The eight catalogs, by name: not the template order (Classes,
    // Species, Conditions, Fauna, Flora, Languages, Damage types, …).
    expect(labels).toEqual([
      "Classes",
      "Conditions",
      "Damage types",
      "Fauna",
      "Flora",
      "Languages",
      "Species",
      "Treasure types",
    ]);
    // One order everywhere: the purge select offers the same list.
    expect(
      [...catalogSelects[1].options].filter((option) => option.value !== "").map((option) => option.textContent),
    ).toEqual(labels);
    // The default value stays the first catalog of the template list.
    expect(catalogSelects[0].value).toBe("classes");
  });

  it("renders the preview classes: new rows without a checkbox, overwrites pre-checked, conflicts unchecked, skips with their reason", async () => {
    await openPreview();
    // New element: no checkbox of its own.
    expect(screen.queryByLabelText("Import over New thing")).toBeNull();
    // Overwrite pre-checked, conflict unchecked.
    const overwriteBox = screen.getByLabelText("Import over Same source (v2)");
    expect((overwriteBox as HTMLInputElement).checked).toBe(true);
    const conflictBox = screen.getByLabelText("Import over Cross source");
    expect((conflictBox as HTMLInputElement).checked).toBe(false);
    // The skip reason shows.
    expect(screen.getByText(/Invalid element for the dataset format/)).toBeDefined();
  });

  it("select-all covers every selectable element at once", async () => {
    await openPreview();
    fireEvent.click(screen.getByLabelText("Select all"));
    expect((screen.getByLabelText("Import over Same source (v2)") as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText("Import over Cross source") as HTMLInputElement).checked).toBe(true);
    // Deactivating clears every checkbox.
    fireEvent.click(screen.getByLabelText("Select all"));
    expect((screen.getByLabelText("Import over Same source (v2)") as HTMLInputElement).checked).toBe(false);
    expect((screen.getByLabelText("Import over Cross source") as HTMLInputElement).checked).toBe(false);
  });

  it("confirms the accepted set and shows the report", async () => {
    const client = clientWithStalledRecordRefresh();
    await openPreview(client);
    fireEvent.click(screen.getByLabelText("Import over Cross source"));
    fireEvent.click(screen.getByRole("button", { name: "Confirm import" }));
    await vi.waitFor(() =>
      expect(screen.getByText(/1 created, 2 updated\./)).toBeDefined(),
    );
    // The preview closes after the run.
    expect(screen.queryByText("New thing")).toBeNull();
    await vi.waitFor(() => expect(client.getQueryState(["gaps"])?.isInvalidated).toBe(true));
  });
});

  it("creates a source through the dialog and selects it", async () => {
    const captured: Array<[string, RequestInit]> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        captured.push([input, init ?? {}]);
        if (input === "/api/sources") {
          return {
            ok: true,
            json: async () => [
              { id: "s0", name: "Internal", attribution: null, internal: true, disabled: false },
              { id: SOURCE_ID, name: "Open5e (SRD 5.2)", attribution: null, internal: false, disabled: false },
            ],
          };
        }
        return { ok: true, json: async () => ({}) };
      }),
    );
    renderWithProviders(<ImportCatalogsTab />);
    await vi.waitFor(() =>
      expect(screen.getAllByText("Target catalog").length).toBeGreaterThanOrEqual(2),
    );
    fireEvent.click(screen.getByRole("button", { name: "New source" }));
    // The dialog mechanism: short, protected-focus task.
    const dialog = screen.getByRole("dialog");
    expect(dialog).toBeDefined();
    fireEvent.change(screen.getByLabelText("Source name"), {
      target: { value: "Ma source 2" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create source" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const post = captured.find(
      ([path, init]) => path === "/api/admin/sources" && init.method === "POST",
    );
    expect(JSON.parse(String(post?.[1].body))).toEqual({ name: "Ma source 2" });
  });

  it("purges the selected records of one source after confirmation", async () => {
    const client = clientWithStalledRecordRefresh();
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    const purgePosts: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.startsWith("/api/admin/catalogs/purge") && init?.method === "POST") {
          const body = JSON.parse(String(init.body)) as Record<string, unknown>;
          purgePosts.push(body);
          return {
            ok: true,
            json: async () => ({ deleted: 1, blocked: [] }),
          };
        }
        if (typeof input === "string" && input.startsWith("/api/admin/catalogs/purge?")) {
          return {
            ok: true,
            json: async () => [
              { id: "r1", slug: "blinded", title: "Blinded" },
              { id: "r2", slug: "charmed", title: "Charmed" },
            ],
          };
        }
        if (input === "/api/sources") {
          return {
            ok: true,
            json: async () => [
              { id: "s0", name: "Internal", attribution: null, internal: true, disabled: false },
              { id: SOURCE_ID, name: "Open5e (SRD 5.2)", attribution: null, internal: false, disabled: false },
            ],
          };
        }
        return { ok: true, json: async () => ({}) };
      }),
    );
    renderWithProviders(<ImportCatalogsTab />, { client });
    await vi.waitFor(() =>
      expect(screen.getByText("Remove imported data")).toBeDefined(),
    );
    // The purge selection is independent from the import's; both
    // sections label their select "Source" — the second is the purge's.
    // The source options load asynchronously: wait, then select.
    await vi.waitFor(() =>
      expect(screen.getAllByRole("option", { name: "Open5e (SRD 5.2)" }).length).toBeGreaterThanOrEqual(2),
    );
    fireEvent.change(screen.getAllByRole("combobox", { name: "Source" })[1], {
      target: { value: SOURCE_ID },
    });
    fireEvent.click(screen.getByRole("button", { name: "List records" }));
    await vi.waitFor(() =>
      expect(screen.getByText("Records bound to this source")).toBeDefined(),
    );
    expect(screen.getByText("Blinded")).toBeDefined();
    // Everything arrives selected; deselecting one narrows the deletion.
    expect((screen.getByLabelText("Delete Blinded") as HTMLInputElement).checked).toBe(true);
    // Deselecting one narrows the deletion to the remaining selection.
    fireEvent.click(screen.getByLabelText("Delete Blinded"));
    expect((screen.getByLabelText("Delete Blinded") as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Delete selected" }));
    await vi.waitFor(() =>
      expect(screen.getByText("1 deleted.")).toBeDefined(),
    );
    expect(confirmSpy).toHaveBeenCalled();
    await vi.waitFor(() => expect(client.getQueryState(["gaps"])?.isInvalidated).toBe(true));
    expect(purgePosts[0]).toMatchObject({
      catalog: "conditions",
      sourceId: SOURCE_ID,
      slugs: ["charmed"],
    });
  });
