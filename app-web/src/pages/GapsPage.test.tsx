import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithProviders } from "../testing/render.js";
import { GapsPage } from "./GapsPage";

const h = vi.hoisted(() => ({
  search: {} as { type?: string },
  navigate: vi.fn(),
  linkProps: {} as Record<string, unknown>,
}));

vi.mock("@tanstack/react-router", () => ({
  useSearch: () => h.search,
  useNavigate: () => h.navigate,
  Link: (props: Record<string, unknown>) => {
    h.linkProps = props;
    return <a href="#">{props.children as React.ReactNode}</a>;
  },
}));

function emptyRecord() {
  return {
    id: "uuid-1",
    slug: "ecole-de-magie",
    title: "École de magie",
    type: "places",
    perimeter: "world",
    tags: [],
    fields: {},
  };
}

function stubFetch(inventory: unknown) {
  return vi.fn(async (input: string | RequestInfo) => {
    const path = String(input);
    if (path === "/api/auth/me") {
      return {
        ok: true,
        json: async () => ({ id: "1", email: "a@b.c", displayName: "DM", role: "admin" }),
      };
    }
    if (path.startsWith("/api/gaps")) {
      return { ok: true, json: async () => inventory };
    }
    if (path.startsWith("/api/records/")) {
      return { ok: true, json: async () => emptyRecord() };
    }
  });
}

const group = {
  id: "uuid-1",
  slug: "ecole-de-magie",
  title: "École de magie",
  type: "places",
  markers: [
    { fieldKey: "public_description", note: "founding date" },
    { fieldKey: "pitch", note: "" },
    { fieldKey: "start.era", note: "the era's name" },
  ],
};

const inventory = {
  records: [group],
  recordCount: 1,
  markerCount: 2,
};

describe("GapsPage", () => {
  beforeEach(() => {
    h.search = {};
    h.navigate.mockClear();
    h.linkProps = {};
    vi.stubGlobal("fetch", stubFetch(inventory));
  });

  it("lists the pending markers grouped by record, field label and note", async () => {
    renderWithProviders(<GapsPage />);
    await screen.findByRole("link", { name: "École de magie" });
    expect(screen.getByText("Public description")).toBeDefined();
    expect(screen.getByText(/— founding date/)).toBeDefined();
    expect(screen.getByText("Pitch")).toBeDefined();
    // The era of a calendar date reads as its date field, then the era.
    expect(screen.getByText("Start — Era")).toBeDefined();
    expect(screen.getAllByText("Places").length).toBeGreaterThan(0);
  });

  it("entries navigate to the record page", async () => {
    renderWithProviders(<GapsPage />);
    await screen.findByRole("link", { name: "École de magie" });
    expect(h.linkProps.to).toBe("/lore/$id");
    expect(h.linkProps.params).toEqual({ id: "uuid-1" });
  });

  it("renders the empty state when no record carries a marker", async () => {
    vi.stubGlobal("fetch", stubFetch({ records: [], recordCount: 0, markerCount: 0 }));
    renderWithProviders(<GapsPage />);
    await vi.waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe(
        "No pending [TO BE SPECIFIED] marker: nothing is left to specify in the records.",
      ),
    );
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("scopes the empty message to the selected category", async () => {
    h.search = { type: "places" };
    vi.stubGlobal("fetch", stubFetch({ records: [], recordCount: 0, markerCount: 0 }));
    renderWithProviders(<GapsPage />);
    await vi.waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe(
        "No pending [TO BE SPECIFIED] marker in the Places category.",
      ),
    );
  });

  it("renders the failed-inventory state with a retry", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: string | RequestInfo) => {
      const path = String(input);
      if (path === "/api/auth/me") {
        return {
          ok: true,
          json: async () => ({ id: "1", email: "a@b.c", displayName: "DM", role: "admin" }),
        };
      }
      return { ok: false, status: 500, json: async () => ({ message: "boom" }) };
    }));
    // No retry backoff: the error state must surface immediately.
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderWithProviders(<GapsPage />, { client });
    await vi.waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe("Loading the inventory failed."),
    );
    expect(screen.getByRole("button", { name: "Retry" })).toBeDefined();
  });

  it("filters by type through the route", async () => {
    renderWithProviders(<GapsPage />);
    await screen.findByRole("link", { name: "École de magie" });
    const typeFilter = screen.getByLabelText("Category");
    fireEvent.change(typeFilter, { target: { value: "places" } });
    const call = h.navigate.mock.calls.at(-1)![0] as {
      search: (previous: Record<string, unknown>) => Record<string, unknown>;
      replace: boolean;
    };
    expect(call.replace).toBe(true);
    expect(call.search({})).toEqual({ type: "places" });
  });
});
