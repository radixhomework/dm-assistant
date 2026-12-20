import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requireBootstrappedRoot } from "./root-guard.js";

/** What the next bootstrap read answers: a body, or "error". */
let answer: unknown;

function stubFetch() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      if (answer === "error") {
        return { ok: false, status: 500, json: async () => ({ message: "Internal server error" }) };
      }
      return { ok: true, json: async () => answer };
    }),
  );
}

/** The guard's outcome: "pass", or the route it redirects to. */
async function outcome(pathname: string, client: QueryClient): Promise<string> {
  try {
    await requireBootstrappedRoot({ location: { pathname }, client });
    return "pass";
  } catch (error) {
    // The router's redirect: a thrown object naming its destination.
    if ((error as { options?: { to?: string } } | null)?.options?.to === "/setup") {
      return "redirect";
    }
    throw error;
  }
}

describe("requireBootstrappedRoot", () => {
  let client: QueryClient;
  beforeEach(() => {
    client = new QueryClient();
    stubFetch();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("leads a route of an instance without an account to /setup", async () => {
    answer = { adminExists: false, worldName: null };
    expect(await outcome("/lore", client)).toBe("redirect");
  });

  it("lets a route through once an account exists, caching the answer", async () => {
    answer = { adminExists: true, worldName: "Ethoria" };
    expect(await outcome("/lore", client)).toBe("pass");
    expect(client.getQueryData(["bootstrap"])).toEqual({ adminExists: true, worldName: "Ethoria" });
  });

  it("leads to /setup when the application does not answer, and caches nothing", async () => {
    // It used to fail open: the visitor entered an empty shell whose
    // pages waited on an API answering 500.
    answer = "error";
    expect(await outcome("/lore", client)).toBe("redirect");
    expect(client.getQueryData(["bootstrap"])).toBeUndefined();
    // The next navigation asks again.
    answer = { adminExists: true, worldName: "Ethoria" };
    expect(await outcome("/lore", client)).toBe("pass");
  });

  it("never redirects /setup, whatever the application answers", async () => {
    answer = "error";
    expect(await outcome("/setup", client)).toBe("pass");
    expect(fetch).not.toHaveBeenCalled();
  });
});
