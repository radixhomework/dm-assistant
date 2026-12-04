vi.mock("@tanstack/react-router", () => ({
  useSearch: () => ({ new: undefined }),
  useNavigate: () => ({ to: vi.fn() }),
  useParams: () => ({ slug: "city-of-glass" }),
  useRouterState: () => ({
    select: () => ({ location: { pathname: "/login" } }),
  }),
  Link: (props: { children?: React.ReactNode }) => <a href="#">{props.children}</a>,
}));

import { describe, expect, it, vi, beforeAll } from "vitest";
import { screen } from "@testing-library/react";
import { LorePage } from "./LorePage";
import { renderWithProviders } from "../testing/render.js";

describe("LorePage", () => {
  beforeAll(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | RequestInfo, _init?: RequestInit) => {
        if (input === "/api/auth/me") {
          return {
            ok: true,
            json: async () => ({
              id: "1",
              email: "a@b.c",
              displayName: "DM",
              role: "admin",
            }),
          };
        }
        if (input === "/api/records?perimeter=world") {
          return {
            ok: true,
            json: async () => [
              {
                id: "1",
                slug: "city-of-glass",
                type: "places",
                perimeter: "world",
                title: "City of Glass",
                tags: [],
                fields: {},
              },
            ],
          };
        }
        return { ok: true, json: async () => [] };
      }),
    );
  });

  it("groups world records by template type", async () => {
    renderWithProviders(<LorePage />, "/");
    // Categories are collapsed by default: the heading carries the count.
    await vi.waitFor(() =>
      expect(screen.getByRole("button", { name: /Places\s*\(1\)/ })).toBeDefined(),
    );
    expect(screen.queryByText("City of Glass")).toBeNull();
    screen.getByRole("button", { name: /Places\s*\(1\)/ }).click();
    await vi.waitFor(() => expect(screen.getByText("City of Glass")).toBeDefined());
  });
});

describe("LorePage gaps link", () => {
  it("links to /gaps with the pending marker count", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | RequestInfo) => {
        const path = String(input);
        if (path === "/api/auth/me") {
          return {
            ok: true,
            json: async () => ({ id: "1", email: "a@b.c", displayName: "DM", role: "admin" }),
          };
        }
        if (path === "/api/records?perimeter=world") {
          return {
            ok: true,
            json: async () => [
              {
                id: "1",
                slug: "city-of-glass",
                type: "places",
                perimeter: "world",
                title: "City of Glass",
                tags: [],
                fields: {},
              },
            ],
          };
        }
        if (path === "/api/gaps") {
          return {
            ok: true,
            json: async () => ({ records: [], recordCount: 0, markerCount: 2 }),
          };
        }
        return { ok: true, json: async () => [] };
      }),
    );
    renderWithProviders(<LorePage />, "/");
    const link = await screen.findByRole("link", { name: "To be specified" });
    await vi.waitFor(() => expect(screen.getByText("(2)")).toBeDefined());
    expect(link).toBeDefined();
  });
});
