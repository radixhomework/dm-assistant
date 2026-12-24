import { beforeEach, describe, expect, it, vi } from "vitest";
import { LoreRecordPage } from "./RecordEditPage";
import { renderWithProviders } from "../testing/render.js";
import { emptyReview } from "../testing/review-fixtures.js";

vi.mock("@tanstack/react-router", () => ({
  useParams: () => ({ id: "rec-1" }),
  useNavigate: () => ({ to: vi.fn() }),
  useRouterState: (opts?: { select?: (s: unknown) => unknown }) =>
    opts?.select
      ? opts.select({ location: { pathname: "/records/city-of-glass", search: {} } })
      : { location: { pathname: "/records/city-of-glass", search: {} } },
}));

describe("RecordEditPage delete", () => {
  beforeEach(() => {
    document.documentElement.lang = "en";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: string) => {
        if (_input === "/api/auth/me") {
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
        if (_input.endsWith("/backlinks")) {
          return { ok: true, json: async () => ({ fields: {}, mentions: [] }) };
        }
        if (_input.endsWith("/review")) {
          return { ok: true, json: async () => emptyReview() };
        }
        return {
          ok: true,
          json: async () => ({
            id: "1",
            slug: "city-of-glass",
            type: "places",
            perimeter: "world",
            title: "City of Glass",
            tags: [],
            fields: {},
          }),
        };
      }),
    );
  });

  it("sends DELETE when the delete button is clicked", async () => {
    const fetchMock = vi.fn(async (input: string, _init?: RequestInit) => {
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
      if (input.endsWith("/backlinks")) {
        return { ok: true, json: async () => ({ fields: {}, mentions: [] }) };
      }
      if (input.endsWith("/review")) {
        return { ok: true, json: async () => emptyReview() };
      }
      return {
        ok: true,
        json: async () => ({
          id: "1",
          slug: "city-of-glass",
          type: "places",
          perimeter: "world",
          title: "City of Glass",
          tags: [],
          fields: {},
        }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);
    renderWithProviders(<LoreRecordPage />, "/records/city-of-glass");
    await vi.waitFor(() => {
      const calls = fetchMock.mock.calls as Array<[string, RequestInit]>;
      expect(calls.some(([path]) => path === "/api/records/rec-1")).toBe(true);
    });
    // The record answered; its reading view renders a moment later.
    const deleteButton = await vi.waitFor(() => {
      const button = [...document.querySelectorAll("button")].find(
        (candidate) => candidate.getAttribute("aria-label") === "Delete",
      );
      if (!button) throw new Error("delete button missing");
      return button;
    });
    // The DM confirms before the record goes.
    vi.spyOn(window, "confirm").mockReturnValue(true);
    deleteButton.click();
    await vi.waitFor(() => {
      const calls = fetchMock.mock.calls as Array<[string, RequestInit]>;
      expect(calls.some(([path, init]) => path === "/api/records/rec-1" && init?.method === "DELETE")).toBe(true);
    });

    // A dismissed confirmation sends nothing.
    vi.mocked(window.confirm).mockReturnValue(false);
    deleteButton.click();
    await vi.waitFor(() => {
      const calls = fetchMock.mock.calls as Array<[string, RequestInit]>;
      const deletions = calls.filter(
        ([path, init]) => path === "/api/records/rec-1" && init?.method === "DELETE",
      );
      expect(deletions).toHaveLength(1);
    });
    await vi.waitFor(() => {
      const calls = fetchMock.mock.calls as Array<[string, RequestInit]>;
      const deletion = calls.find(
        ([path, init]) => path === "/api/records/rec-1" && init?.method === "DELETE",
      );
      expect(deletion).toBeDefined();
    });
  });
});
