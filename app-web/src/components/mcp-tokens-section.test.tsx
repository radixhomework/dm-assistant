import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { McpTokensSection } from "./mcp-tokens-section";
import { renderWithProviders } from "../testing/render.js";

type Stored = { id: string; name: string; scope: string; createdAt: string; revokedAt: string | null };

let stored: Stored[];
let calls: Array<{ method: string; path: string; body: unknown }>;
let createdSecret: string;
let refuseCreation: string | null;

function mockApi() {
  stored = [];
  calls = [];
  createdSecret = "dmt_a-new-secret-value";
  refuseCreation = null;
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
      if (input === "/api/account/mcp-tokens" && method === "GET") {
        return { ok: true, json: async () => stored };
      }
      if (input === "/api/account/mcp-tokens" && method === "POST") {
        if (refuseCreation) {
          return { ok: false, status: 400, json: async () => ({ code: refuseCreation }) };
        }
        const body = JSON.parse(String(init?.body)) as { name: string; scope: string };
        const token = {
          id: "t-new",
          name: body.name,
          scope: body.scope,
          createdAt: "2026-12-17T10:00:00.000Z",
          revokedAt: null,
        };
        stored = [...stored, token];
        return { ok: true, json: async () => ({ ...token, secret: createdSecret }) };
      }
      if (method === "DELETE" && input.startsWith("/api/account/mcp-tokens/")) {
        stored = stored.map((token) =>
          token.id === input.slice("/api/account/mcp-tokens/".length)
            ? { ...token, revokedAt: "2026-12-17T11:00:00.000Z" }
            : token,
        );
        return { ok: true, status: 204, json: async () => ({}) };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    }),
  );
}

function token(overrides: Partial<Stored> = {}): Stored {
  return {
    id: "t1",
    name: "claude",
    scope: "read",
    createdAt: "2026-12-01T10:00:00.000Z",
    revokedAt: null,
    ...overrides,
  };
}

describe("McpTokensSection", () => {
  beforeEach(() => {
    mockApi();
    vi.stubGlobal("confirm", vi.fn(() => true));
  });

  it("shows the empty state when the account has no token", async () => {
    renderWithProviders(<McpTokensSection />);
    expect(await screen.findByText("No token yet. Create one to connect a harness.")).toBeDefined();
  });

  it("creates a token and shows its secret once, with the server address", async () => {
    renderWithProviders(<McpTokensSection />);
    await screen.findByText("No token yet. Create one to connect a harness.");

    fireEvent.change(screen.getByLabelText("Token name"), { target: { value: "claude" } });
    fireEvent.change(screen.getByLabelText("Scope"), { target: { value: "propose" } });
    fireEvent.click(screen.getByText("Create token"));

    expect(await screen.findByText("Token « claude » is created.")).toBeDefined();
    const secret = screen.getByLabelText("Secret") as HTMLInputElement;
    expect(secret.value).toBe("dmt_a-new-secret-value");
    expect((screen.getByLabelText("Server address") as HTMLInputElement).value).toMatch(/\/mcp$/);
    expect(
      screen.getByText(/The secret is shown this once only/),
    ).toBeDefined();
    expect(calls.find((call) => call.method === "POST")?.body).toEqual({ name: "claude", scope: "propose" });

    // The list shows the token without any secret.
    const list = screen.getByRole("list", { name: "MCP tokens" });
    expect(within(list).getByText("claude")).toBeDefined();
    expect(within(list).getByText("Read, annotate and propose")).toBeDefined();
    expect(list.textContent).not.toContain("dmt_");

    // "Done" dismisses the secret; it is not recoverable from the page.
    fireEvent.click(screen.getByText("I have copied it"));
    expect(screen.queryByLabelText("Secret")).toBeNull();
    expect(document.body.textContent).not.toContain("dmt_a-new-secret-value");
  });

  it("updates the scope hint as the scope changes", async () => {
    renderWithProviders(<McpTokensSection />);
    await screen.findByText("No token yet. Create one to connect a harness.");
    expect(screen.getByText("Reads and searches records. Nothing else.")).toBeDefined();
    fireEvent.change(screen.getByLabelText("Scope"), { target: { value: "annotate" } });
    expect(
      screen.getByText("Reads, and flags coherence inconsistencies on records for you to resolve."),
    ).toBeDefined();
  });

  it("lists the tokens with scope and dates, and offers revoke on active ones only", async () => {
    stored = [
      token(),
      token({ id: "t2", name: "old", revokedAt: "2026-12-10T10:00:00.000Z" }),
    ];
    renderWithProviders(<McpTokensSection />);
    const list = await screen.findByRole("list", { name: "MCP tokens" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(within(items[0]!).getByText("claude")).toBeDefined();
    expect(within(items[0]!).getByRole("button", { name: "Revoke" })).toBeDefined();
    expect(within(items[1]!).getByText(/Revoked on/)).toBeDefined();
    expect(within(items[1]!).queryByRole("button")).toBeNull();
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
    expect(calls.find((call) => call.method === "DELETE")?.path).toBe("/api/account/mcp-tokens/t1");
  });

  it("does not revoke when the confirmation is dismissed", async () => {
    stored = [token()];
    vi.stubGlobal("confirm", vi.fn(() => false));
    renderWithProviders(<McpTokensSection />);
    const list = await screen.findByRole("list", { name: "MCP tokens" });
    fireEvent.click(within(list).getByRole("button", { name: "Revoke" }));
    expect(calls.some((call) => call.method === "DELETE")).toBe(false);
    expect(within(list).getByRole("button", { name: "Revoke" })).toBeDefined();
  });

  it("translates a refused creation", async () => {
    refuseCreation = "mcp_token_invalid";
    renderWithProviders(<McpTokensSection />);
    await screen.findByText("No token yet. Create one to connect a harness.");
    fireEvent.change(screen.getByLabelText("Token name"), { target: { value: "x" } });
    fireEvent.click(screen.getByText("Create token"));
    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      "The token needs a name and a scope.",
    );
    expect(screen.queryByLabelText("Secret")).toBeNull();
  });
});
