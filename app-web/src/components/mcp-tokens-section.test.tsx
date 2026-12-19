import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { McpTokensSection } from "./mcp-tokens-section";
import { renderWithProviders } from "../testing/render.js";

type Stored = {
  id: string;
  name: string;
  scope: string;
  lifetimeDays: number;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  state: "active" | "expired" | "revoked";
};

const BASE = "/api/account/mcp-tokens";

let stored: Stored[];
let calls: Array<{ method: string; path: string; body: unknown }>;
let mintedSecret: string;
let refuseCreation: string | null;
let refuseRotation: string | null;
let rotations: number;

function stateOf(token: Omit<Stored, "state">): Stored["state"] {
  if (token.revokedAt !== null) return "revoked";
  return new Date(token.expiresAt).getTime() > Date.now()
    ? "active"
    : "expired";
}

function mockApi() {
  stored = [];
  calls = [];
  mintedSecret = "dmt_a-new-secret-value";
  rotations = 0;
  refuseCreation = null;
  refuseRotation = null;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const rawBody = init?.body;
      calls.push({
        method,
        path: input,
        body: rawBody ? JSON.parse(String(rawBody)) : undefined,
      });
      if (input === BASE && method === "GET") {
        return { ok: true, json: async () => stored };
      }
      if (input === BASE && method === "POST") {
        if (refuseCreation) {
          return {
            ok: false,
            status: 400,
            json: async () => ({ code: refuseCreation }),
          };
        }
        const body = JSON.parse(String(rawBody)) as {
          name: string;
          scope: string;
          lifetimeDays: number;
        };
        const created = {
          id: `t-${stored.length + 1}`,
          name: body.name,
          scope: body.scope,
          lifetimeDays: body.lifetimeDays,
          createdAt: "2026-12-18T10:00:00.000Z",
          expiresAt: new Date(
            Date.now() + body.lifetimeDays * 86_400_000,
          ).toISOString(),
          revokedAt: null,
        };
        const token: Stored = { ...created, state: stateOf(created) };
        stored = [...stored, token];
        return {
          ok: true,
          json: async () => ({ ...token, secret: mintedSecret }),
        };
      }
      if (method === "POST" && input.endsWith("/revoke")) {
        stored = stored.map((token) =>
          token.id === input.slice(BASE.length + 1, -"/revoke".length)
            ? {
                ...token,
                revokedAt: "2026-12-18T11:00:00.000Z",
                state: "revoked" as const,
              }
            : token,
        );
        return { ok: true, status: 204, json: async () => ({}) };
      }
      if (method === "POST" && input.endsWith("/rotate")) {
        const id = input.slice(BASE.length + 1, -"/rotate".length);
        const target = stored.find((token) => token.id === id);
        if (!target)
          return {
            ok: false,
            status: 404,
            json: async () => ({ code: "mcp_token_not_found" }),
          };
        if (refuseRotation) {
          return {
            ok: false,
            status: 409,
            json: async () => ({ code: refuseRotation }),
          };
        }
        if (target.state === "revoked") {
          return {
            ok: false,
            status: 409,
            json: async () => ({ code: "mcp_token_revoked" }),
          };
        }
        const rotated = {
          ...target,
          expiresAt: new Date(
            Date.now() + target.lifetimeDays * 86_400_000,
          ).toISOString(),
          state: "active" as const,
        };
        stored = stored.map((token) => (token.id === id ? rotated : token));
        return {
          ok: true,
          json: async () => ({
            ...rotated,
            // Each rotation mints a new secret.
            secret:
              ++rotations === 1 ? mintedSecret : "dmt_rotated-again-value",
          }),
        };
      }
      if (method === "DELETE" && input.startsWith(`${BASE}/`)) {
        stored = stored.filter(
          (token) => token.id !== input.slice(BASE.length + 1),
        );
        return { ok: true, status: 204, json: async () => ({}) };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    }),
  );
}

function token(overrides: Partial<Stored> = {}): Stored {
  const base = {
    id: "t1",
    name: "claude",
    scope: "read",
    lifetimeDays: 30,
    createdAt: "2026-12-01T10:00:00.000Z",
    expiresAt: new Date(Date.now() + 20 * 86_400_000).toISOString(),
    revokedAt: null,
    ...overrides,
  };
  return { ...base, state: stateOf(base) };
}

const past = (days: number) =>
  new Date(Date.now() - days * 86_400_000).toISOString();

describe("McpTokensSection", () => {
  beforeEach(() => {
    mockApi();
    vi.stubGlobal(
      "confirm",
      vi.fn(() => true),
    );
  });

  it("shows the empty state when the account has no token", async () => {
    renderWithProviders(<McpTokensSection />);
    expect(
      await screen.findByText("No token yet. Create one to connect a harness."),
    ).toBeDefined();
  });

  it("creates a token with its lifetime and shows its secret once, with the server address", async () => {
    renderWithProviders(<McpTokensSection />);
    await screen.findByText("No token yet. Create one to connect a harness.");

    fireEvent.change(screen.getByLabelText("Token name"), {
      target: { value: "claude" },
    });
    fireEvent.change(screen.getByLabelText("Scope"), {
      target: { value: "propose" },
    });
    fireEvent.change(screen.getByLabelText("Lifetime"), {
      target: { value: "45" },
    });
    fireEvent.click(screen.getByText("Create token"));

    expect(
      await screen.findByText("Token « claude » is created."),
    ).toBeDefined();
    const secret = screen.getByLabelText("Secret") as HTMLInputElement;
    expect(secret.value).toBe("dmt_a-new-secret-value");
    expect(
      (screen.getByLabelText("Server address") as HTMLInputElement).value,
    ).toMatch(/\/mcp$/);
    expect(
      screen.getByText(/The secret is shown this once only/),
    ).toBeDefined();
    expect(
      calls.find((call) => call.method === "POST" && call.path === BASE)?.body,
    ).toEqual({
      name: "claude",
      scope: "propose",
      lifetimeDays: 45,
    });

    // The list shows the token with its expiry, without any secret.
    const list = screen.getByRole("list", { name: "MCP tokens" });
    expect(within(list).getByText("claude")).toBeDefined();
    expect(within(list).getByText(/Expires on/)).toBeDefined();
    expect(list.textContent).not.toContain("dmt_");

    // "Done" dismisses the secret; it is not recoverable from the page.
    fireEvent.click(screen.getByText("I have copied it"));
    expect(screen.queryByLabelText("Secret")).toBeNull();
    expect(document.body.textContent).not.toContain("dmt_a-new-secret-value");
  });

  it("proposes a 90-day lifetime by default", async () => {
    renderWithProviders(<McpTokensSection />);
    await screen.findByText("No token yet. Create one to connect a harness.");
    expect((screen.getByLabelText("Lifetime") as HTMLInputElement).value).toBe(
      "90",
    );
  });

  it("updates the scope hint as the scope changes", async () => {
    renderWithProviders(<McpTokensSection />);
    await screen.findByText("No token yet. Create one to connect a harness.");
    expect(
      screen.getByText("Reads and searches records. Nothing else."),
    ).toBeDefined();
    fireEvent.change(screen.getByLabelText("Scope"), {
      target: { value: "annotate" },
    });
    expect(
      screen.getByText(
        "Reads, and flags coherence inconsistencies on records for you to resolve.",
      ),
    ).toBeDefined();
  });

  it("shows each token in its own state, with the actions that state allows", async () => {
    stored = [
      token({ id: "a", name: "live" }),
      token({ id: "e", name: "dead", expiresAt: past(2) }),
      token({ id: "r", name: "off", revokedAt: past(1) }),
    ];
    renderWithProviders(<McpTokensSection />);
    const list = await screen.findByRole("list", { name: "MCP tokens" });
    const [live, dead, off] = within(list).getAllByRole("listitem");

    expect(within(live!).getByText(/Expires on/)).toBeDefined();
    expect(
      within(live!).getByRole("button", { name: "Rotate key" }),
    ).toBeDefined();
    expect(within(live!).getByRole("button", { name: "Revoke" })).toBeDefined();
    expect(within(live!).getByRole("button", { name: "Delete" })).toBeDefined();

    // Expired: no revocation left to do, a rotation brings it back.
    expect(within(dead!).getByText(/Expired on/)).toBeDefined();
    expect(
      within(dead!).getByRole("button", { name: "Rotate key" }),
    ).toBeDefined();
    expect(within(dead!).queryByRole("button", { name: "Revoke" })).toBeNull();
    expect(within(dead!).getByRole("button", { name: "Delete" })).toBeDefined();

    // Revoked: final — only the deletion remains.
    expect(within(off!).getByText(/Revoked on/)).toBeDefined();
    expect(
      within(off!).queryByRole("button", { name: "Rotate key" }),
    ).toBeNull();
    expect(within(off!).queryByRole("button", { name: "Revoke" })).toBeNull();
    expect(within(off!).getByRole("button", { name: "Delete" })).toBeDefined();
  });

  it("revokes after confirmation and updates the list", async () => {
    stored = [token()];
    renderWithProviders(<McpTokensSection />);
    const list = await screen.findByRole("list", { name: "MCP tokens" });
    fireEvent.click(within(list).getByRole("button", { name: "Revoke" }));
    expect(globalThis.confirm).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(within(list).getByText(/Revoked on/)).toBeDefined(),
    );
    expect(
      calls.find(
        (call) => call.method === "POST" && call.path.endsWith("/revoke"),
      )?.path,
    ).toBe(`${BASE}/t1/revoke`);
  });

  it("does not revoke when the confirmation is dismissed", async () => {
    stored = [token()];
    vi.stubGlobal(
      "confirm",
      vi.fn(() => false),
    );
    renderWithProviders(<McpTokensSection />);
    const list = await screen.findByRole("list", { name: "MCP tokens" });
    fireEvent.click(within(list).getByRole("button", { name: "Revoke" }));
    expect(calls.some((call) => call.path.endsWith("/revoke"))).toBe(false);
    expect(within(list).getByRole("button", { name: "Revoke" })).toBeDefined();
  });

  it("rotates after confirmation: a new secret once, the expiry moved", async () => {
    stored = [token({ expiresAt: past(10) })];
    renderWithProviders(<McpTokensSection />);
    const list = await screen.findByRole("list", { name: "MCP tokens" });
    expect(within(list).getByText(/Expired on/)).toBeDefined();

    fireEvent.click(within(list).getByRole("button", { name: "Rotate key" }));
    expect(globalThis.confirm).toHaveBeenCalledTimes(1);
    expect(
      await screen.findByText("The key of « claude » is regenerated."),
    ).toBeDefined();
    expect((screen.getByLabelText("Secret") as HTMLInputElement).value).toBe(
      "dmt_a-new-secret-value",
    );
    expect(
      calls.find(
        (call) => call.method === "POST" && call.path.endsWith("/rotate"),
      )?.path,
    ).toBe(`${BASE}/t1/rotate`);
    await waitFor(() =>
      expect(within(list).getByText(/Expires on/)).toBeDefined(),
    );
    expect(within(list).queryByText(/Expired on/)).toBeNull();
  });

  it("blocks conflicting actions only for the token being rotated, then allows retry", async () => {
    stored = [token(), token({ id: "t2", name: "another" })];
    refuseRotation = "mcp_token_revoked";
    renderWithProviders(<McpTokensSection />);
    const list = await screen.findByRole("list", { name: "MCP tokens" });
    const [first, second] = within(list).getAllByRole("listitem");
    const actions = within(first!).getAllByRole("button");
    const rotate = within(first!).getByRole("button", { name: "Rotate key" });

    fireEvent.click(rotate);
    for (const action of actions) {
      expect(action).toHaveProperty("disabled", true);
      fireEvent.click(action);
    }
    expect(
      within(second!).getByRole("button", { name: "Rotate key" }),
    ).toHaveProperty("disabled", false);
    expect(calls.filter((call) => call.method !== "GET")).toHaveLength(1);

    await screen.findByRole("alert");
    for (const action of actions)
      expect(action).toHaveProperty("disabled", false);
    refuseRotation = null;
    fireEvent.click(rotate);
    await screen.findByText("The key of « claude » is regenerated.");
    await waitFor(() => expect(rotate).toHaveProperty("disabled", false));
  });

  it("does not rotate when the confirmation is dismissed", async () => {
    stored = [token()];
    vi.stubGlobal(
      "confirm",
      vi.fn(() => false),
    );
    renderWithProviders(<McpTokensSection />);
    const list = await screen.findByRole("list", { name: "MCP tokens" });
    fireEvent.click(within(list).getByRole("button", { name: "Rotate key" }));
    expect(calls.some((call) => call.path.endsWith("/rotate"))).toBe(false);
    expect(screen.queryByLabelText("Secret")).toBeNull();
  });

  it("translates a refused rotation", async () => {
    stored = [token()];
    refuseRotation = "mcp_token_revoked";
    renderWithProviders(<McpTokensSection />);
    const list = await screen.findByRole("list", { name: "MCP tokens" });
    fireEvent.click(within(list).getByRole("button", { name: "Rotate key" }));
    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      "This token is revoked. Create a new one to issue a new secret.",
    );
    expect(screen.queryByLabelText("Secret")).toBeNull();
  });

  it("deletes after confirmation and the row disappears", async () => {
    stored = [
      token({ id: "r", revokedAt: past(1) }),
      token({ id: "a", name: "live" }),
    ];
    renderWithProviders(<McpTokensSection />);
    const list = await screen.findByRole("list", { name: "MCP tokens" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);

    const revoked = within(list).getAllByRole("listitem")[0]!;
    fireEvent.click(within(revoked).getByRole("button", { name: "Delete" }));
    expect(globalThis.confirm).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(within(list).getAllByRole("listitem")).toHaveLength(1),
    );
    expect(calls.find((call) => call.method === "DELETE")?.path).toBe(
      `${BASE}/r`,
    );
    expect(within(list).getByText("live")).toBeDefined();
  });

  it("does not delete when the confirmation is dismissed", async () => {
    stored = [token()];
    vi.stubGlobal(
      "confirm",
      vi.fn(() => false),
    );
    renderWithProviders(<McpTokensSection />);
    const list = await screen.findByRole("list", { name: "MCP tokens" });
    fireEvent.click(within(list).getByRole("button", { name: "Delete" }));
    expect(calls.some((call) => call.method === "DELETE")).toBe(false);
    expect(within(list).getByText("claude")).toBeDefined();
  });

  it("creates one token however many times the button is pressed while the request is pending", async () => {
    // The creation answer only arrives when the test releases it.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const fetchMock = fetch as ReturnType<typeof vi.fn>;
    const immediate = fetchMock.getMockImplementation() as (
      input: string,
      init?: RequestInit,
    ) => Promise<unknown>;
    fetchMock.mockImplementation(async (input: string, init?: RequestInit) => {
      const answer = await immediate(input, init);
      if (init?.method === "POST" && input === BASE) await gate;
      return answer;
    });

    renderWithProviders(<McpTokensSection />);
    await screen.findByText("No token yet. Create one to connect a harness.");
    fireEvent.change(screen.getByLabelText("Token name"), {
      target: { value: "claude" },
    });
    const button = screen.getByText("Create token") as HTMLButtonElement;
    fireEvent.click(button);
    await waitFor(() => expect(button.disabled).toBe(true));
    fireEvent.submit(button.closest("form")!);

    release();
    expect(
      await screen.findByText("Token « claude » is created."),
    ).toBeDefined();
    expect(
      calls.filter((call) => call.method === "POST" && call.path === BASE),
    ).toHaveLength(1);
    await waitFor(() => expect(button.disabled).toBe(false));
  });

  it("shows Copied only after the clipboard took the value, and not for the next secret", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });

    renderWithProviders(<McpTokensSection />);
    await screen.findByText("No token yet. Create one to connect a harness.");
    fireEvent.change(screen.getByLabelText("Token name"), {
      target: { value: "one" },
    });
    fireEvent.click(screen.getByText("Create token"));
    await screen.findByText("Token « one » is created.");
    fireEvent.click(screen.getByLabelText("Copy the secret"));
    expect(await screen.findByText("Copied")).toBeDefined();

    // The next secret starts un-copied: the clipboard still holds the previous one.
    fireEvent.click(screen.getByText("I have copied it"));
    fireEvent.change(screen.getByLabelText("Token name"), {
      target: { value: "two" },
    });
    fireEvent.click(screen.getByText("Create token"));
    await screen.findByText("Token « two » is created.");
    expect(screen.queryByText("Copied")).toBeNull();

    // A refused clipboard never claims a copy: the value is selected for a manual one.
    const select = vi.fn();
    writeText.mockRejectedValueOnce(new Error("refused"));
    const secret = screen.getByLabelText("Secret") as HTMLInputElement;
    secret.select = select;
    fireEvent.click(screen.getByLabelText("Copy the secret"));
    await waitFor(() => expect(select).toHaveBeenCalled());
    expect(screen.queryByText("Copied")).toBeNull();
  });

  it("does not claim Copied for the secret a rotation just replaced", async () => {
    vi.stubGlobal("navigator", {
      ...navigator,
      clipboard: { writeText: vi.fn(async () => {}) },
    });
    stored = [token()];
    renderWithProviders(<McpTokensSection />);
    const list = await screen.findByRole("list", { name: "MCP tokens" });
    fireEvent.click(within(list).getByText("Rotate key"));
    await screen.findByText("The key of « claude » is regenerated.");
    fireEvent.click(screen.getByLabelText("Copy the secret"));
    expect(await screen.findByText("Copied")).toBeDefined();

    // The same token, rotated again without dismissing: the new secret
    // is not in the clipboard.
    const rows = screen.getByRole("list", { name: "MCP tokens" });
    fireEvent.click(within(rows).getByText("Rotate key"));
    await waitFor(() =>
      expect((screen.getByLabelText("Secret") as HTMLInputElement).value).toBe(
        "dmt_rotated-again-value",
      ),
    );
    expect(screen.queryByText("Copied")).toBeNull();
  });

  it("translates a refused creation", async () => {
    refuseCreation = "mcp_token_invalid";
    renderWithProviders(<McpTokensSection />);
    await screen.findByText("No token yet. Create one to connect a harness.");
    fireEvent.change(screen.getByLabelText("Token name"), {
      target: { value: "x" },
    });
    fireEvent.click(screen.getByText("Create token"));
    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      "The token needs a name, a scope and a lifetime.",
    );
    expect(screen.queryByLabelText("Secret")).toBeNull();
  });
});
