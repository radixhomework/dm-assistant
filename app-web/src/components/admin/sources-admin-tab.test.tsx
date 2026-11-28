import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { SourcesAdminTab } from "./sources-admin-tab.js";
import { renderWithProviders } from "../../testing/render.js";

const INTERNAL = { id: "s0", name: "Internal", attribution: null, internal: true, disabled: false };
const EXTERNAL = {
  id: "s1",
  name: "Open5e (SRD 5.2)",
  attribution: "Imported from api.open5e.com",
  internal: false,
  disabled: false,
};

function mockApi(captured: Array<[string, RequestInit]> = []) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      captured.push([input, init ?? {}]);
      if (input === "/api/sources") {
        return { ok: true, json: async () => [INTERNAL, EXTERNAL] };
      }
      return { ok: true, json: async () => ({}) };
    }),
  );
}

describe("SourcesAdminTab (srd-catalog-import)", () => {
  beforeEach(() => {
    document.documentElement.lang = "en";
  });

  it("lists the Internal source without management actions", async () => {
    mockApi();
    renderWithProviders(<SourcesAdminTab />);
    await vi.waitFor(() => expect(screen.getByText("Internal")).toBeDefined());
    expect(screen.getByText("Open5e (SRD 5.2)")).toBeDefined();
    expect(screen.getByText("Imported from api.open5e.com")).toBeDefined();
    // The Internal row carries no management action at all.
    const internalRow = screen.getByText("Internal").closest("li");
    expect(internalRow?.querySelectorAll("button").length ?? 0).toBe(0);
  });

  it("creates a source through the dialog", async () => {
    const captured: Array<[string, RequestInit]> = [];
    mockApi(captured);
    renderWithProviders(<SourcesAdminTab />);
    await vi.waitFor(() => expect(screen.getByText("Internal")).toBeDefined());
    fireEvent.click(screen.getByRole("button", { name: "New source" }));
    expect(screen.getByRole("dialog")).toBeDefined();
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

  it("renames a source and rewrites its credit line through the edit dialog", async () => {
    const captured: Array<[string, RequestInit]> = [];
    mockApi(captured);
    renderWithProviders(<SourcesAdminTab />);
    await vi.waitFor(() => expect(screen.getByText("Open5e (SRD 5.2)")).toBeDefined());
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Source name"), {
      target: { value: "Open5e (SRD)" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const patch = captured.find(
      ([path, init]) => path === "/api/admin/sources/s1" && init.method === "PATCH",
    );
    expect(JSON.parse(String(patch?.[1].body))).toEqual({
      name: "Open5e (SRD)",
      attribution: "Imported from api.open5e.com",
    });
  });

  it("disables a source out of import selection", async () => {
    const captured: Array<[string, RequestInit]> = [];
    mockApi(captured);
    renderWithProviders(<SourcesAdminTab />);
    await vi.waitFor(() => expect(screen.getByRole("button", { name: "Disable" })).toBeDefined());
    fireEvent.click(screen.getByRole("button", { name: "Disable" }));
    await vi.waitFor(() =>
      expect(screen.getByText(/out of import selection/)).toBeDefined(),
    );
    const patch = captured.find(
      ([path, init]) => path === "/api/admin/sources/s1" && init.method === "PATCH",
    );
    expect(JSON.parse(String(patch?.[1].body))).toEqual({ disabled: true });
  });
});
