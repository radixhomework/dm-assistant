vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  useParams: () => ({ slug: "city-of-glass" }),
  useRouterState: () => ({
    select: () => ({ location: { pathname: "/login" } }),
  }),
  Link: (props: { children?: React.ReactNode }) => <a>{props.children}</a>,
}));

import { describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import { LoginPage } from "./LoginPage";
import { renderWithProviders } from "../testing/render.js";

describe("LoginPage", () => {
  function stubBootstrap(worldName: string | null) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) =>
        input === "/api/bootstrap"
          ? { ok: true, json: async () => ({ adminExists: true, worldName }) }
          : { ok: true, json: async () => ({}) },
      ),
    );
  }

  it("renders the form labels in the active locale", async () => {
    stubBootstrap("Fraëweld");
    renderWithProviders(<LoginPage />, "/login");
    // The name arrives with the bootstrap state; before it the page
    // shows the application name.
    await vi.waitFor(() =>
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Fraëweld"),
    );
    expect(screen.getByText("Username")).toBeDefined();
    // The generic "Log in" heading is gone; the words survive only as
    // the submit button.
    expect(screen.queryAllByRole("heading", { name: "Log in" })).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Log in" })).toBeDefined();
  });

  it("shows the application name before the world is named", async () => {
    stubBootstrap(null);
    renderWithProviders(<LoginPage />, "/login");
    const heading = await screen.findByRole("heading", { level: 1 });
    expect(heading.textContent).not.toBe("");
    expect(heading.textContent).not.toBe("Fraëweld");
    // The logo sits above the name.
    const logo = screen.getByRole("img");
    expect(logo.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("posts credentials to the login endpoint on submit", async () => {
    const fetchMock = vi.fn(async (_input: string | RequestInfo, _init?: RequestInit) => ({
      ok: true,
      json: async () => ({}),
    }));
    vi.stubGlobal("fetch", fetchMock);
    renderWithProviders(<LoginPage />, "/login");
    const form = document.querySelector("form");
    if (!form) throw new Error("form missing");
    const identifier = form.querySelector('input[name="username"]');
    const password = form.querySelector('input[name="password"]');
    if (!identifier || !password) throw new Error("inputs missing");
    (identifier as HTMLInputElement).value = "dm";
    (password as HTMLInputElement).value = "a-long-enough-passphrase";
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    // The page also reads the public bootstrap state for its heading.
    await vi.waitFor(() =>
      expect(fetchMock.mock.calls.some((call) => call[0] === "/api/auth/login")).toBe(true),
    );
  });
});

describe("LoginPage errors", () => {
  it("shows the API error message on failed login", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: false,
        json: async () => ({ message: "This account is blocked" }),
      })),
    );
    renderWithProviders(<LoginPage />, "/login");
    const form = document.querySelector("form");
    if (!form) throw new Error("form missing");
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await vi.waitFor(() =>
      expect(screen.getByText(/This account is blocked/)).toBeDefined(),
    );
  });
});
