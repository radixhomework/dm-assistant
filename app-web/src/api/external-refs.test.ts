import { afterEach, describe, expect, it, vi } from "vitest";
import {
  confirmRefPurge,
  deleteExternalRef,
  importExternalRefs,
  updateExternalRef,
} from "./external-refs.js";
import { ApiError } from "./client.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("external-refs api client", () => {
  it("sends the entry patch and parses the view", async () => {
    let captured: { path: string; init: RequestInit } | null = null;
    vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
      captured = { path, init: init ?? {} };
      return { ok: true, json: async () => ({ id: "r1", sourceId: "s1", sourceName: "aidedd.org", kind: "monster", name: "Goblin", url: "https://x.example/goblin" }) };
    }));
    const view = await updateExternalRef("r1", { name: "Gobelin" });
    // The client returns the server's view (the mock answer), not an echo.
    expect(view).toMatchObject({ id: "r1", sourceName: "aidedd.org", name: "Goblin" });
    expect(captured!.path).toBe("/api/admin/external-refs/r1");
    expect(captured!.init.method).toBe("PATCH");
    expect(JSON.parse(String(captured!.init.body))).toEqual({ name: "Gobelin" });
  });

  it("sends the entry deletion without a body", async () => {
    let captured: { init: RequestInit } | null = null;
    vi.stubGlobal("fetch", vi.fn(async (_path: string, init?: RequestInit) => {
      captured = { init: init ?? {} };
      // A 204 answers with no JSON at all.
      return { ok: true, status: 204, json: async () => { throw new Error("no body"); } };
    }));
    await expect(deleteExternalRef("r1")).resolves.toBeUndefined();
    expect(captured!.init.method).toBe("DELETE");
  });

  it("carries the stable error code when the import file is refused", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: false,
      json: async () => ({ message: "import_invalid_payload", code: "import_invalid_payload" }),
    })));
    const file = new File(["[]"], "refs.json", { type: "application/json" });
    const failure = await importExternalRefs("s1", file).then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(ApiError);
    expect((failure as ApiError).code).toBe("import_invalid_payload");
  });

  it("posts the purge confirm with the accepted ids", async () => {
    let captured: { path: string; init: RequestInit } | null = null;
    vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
      captured = { path, init: init ?? {} };
      return { ok: true, json: async () => ({ deleted: 1, removed: [{ kind: "spell", name: "Fireball" }] }) };
    }));
    const report = await confirmRefPurge("s1", ["r1"]);
    expect(report.deleted).toBe(1);
    expect(captured!.path).toBe("/api/admin/external-refs/purge");
    expect(captured!.init.method).toBe("POST");
    expect(JSON.parse(String(captured!.init.body))).toEqual({ sourceId: "s1", ids: ["r1"] });
  });
});
