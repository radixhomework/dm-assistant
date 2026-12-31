import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { CampaignsPage } from "./CampaignsPage";
import { renderWithProviders } from "../testing/render.js";

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => ({ to: vi.fn() }),
  Link: (props: { children?: React.ReactNode }) => <a>{props.children}</a>,
}));

describe("CampaignsPage create", () => {
  beforeEach(() => {
    document.documentElement.lang = "en";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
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
        if (input === "/api/records?perimeter=campaign&type=campaign") {
          return { ok: true, json: async () => [] };
        }
        if (input === "/api/records" && init?.method === "POST") {
          return { ok: true, json: async () => ({}) };
        }
        return { ok: true, json: async () => ({}) };
      }),
    );
  });

  it("creates a campaign via the creation form", async () => {
    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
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
      if (input === "/api/records?perimeter=campaign&type=campaign") {
        return { ok: true, json: async () => [] };
      }
      if (input === "/api/records" && init?.method === "POST") {
        return { ok: true, json: async () => ({}) };
      }
      return { ok: true, json: async () => ({}) };
    });
    vi.stubGlobal("fetch", fetchMock);
    renderWithProviders(<CampaignsPage />, "/campaigns");
    await vi.waitFor(() =>
      expect(screen.getByText("New campaign")).toBeDefined(),
    );
    screen.getByText("New campaign").click();
    await vi.waitFor(() => {
      const form = document.querySelector("form");
      expect(form).not.toBeNull();
    });
    // A campaign's slug carries its type prefix, pre-filled from the title.
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "The North Realm" } });
    expect((screen.getByLabelText("Slug") as HTMLInputElement).value).toBe("campaign-the-north-realm");
    screen.getByText("Create").click();
    await vi.waitFor(() => {
      const calls = fetchMock.mock.calls as Array<[string, RequestInit]>;
      const post = calls.find(
        ([path, init]) => path === "/api/records" && init?.method === "POST",
      );
      expect(post).toBeDefined();
    });
    const post = (fetchMock.mock.calls as Array<[string, RequestInit]>).find(
      ([path, init]) => path === "/api/records" && init?.method === "POST",
    );
    expect(JSON.parse(post![1]!.body as string)).toMatchObject({
      slug: "campaign-the-north-realm",
      title: "The North Realm",
      type: "campaign",
    });
  });
});
