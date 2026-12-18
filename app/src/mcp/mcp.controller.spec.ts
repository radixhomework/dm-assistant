import { EventEmitter } from "node:events";
import type { Request, Response } from "express";
import { NotFoundException } from "@nestjs/common";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { McpCaller } from "./mcp-tokens.service.js";

type Registered = {
  name: string;
  config: { annotations?: { readOnlyHint?: boolean } };
  callback: (args: Record<string, unknown>) => Promise<Record<string, unknown>>;
};

const mocks = vi.hoisted(() => ({
  connect: vi.fn(),
  transportClose: vi.fn(),
  serverClose: vi.fn(),
  handleRequest: vi.fn(),
  registered: [] as Registered[],
  setRequestHandler: vi.fn(),
}));

vi.mock("@modelcontextprotocol/sdk/server/mcp.js", () => ({
  McpServer: vi.fn(function () {
    return {
      connect: mocks.connect,
      close: mocks.serverClose,
      // The protocol server the controller answers `tools/call` on.
      server: { setRequestHandler: mocks.setRequestHandler },
      registerTool(name: string, config: Registered["config"], callback: Registered["callback"]) {
        mocks.registered.push({ name, config, callback });
      },
    };
  }),
}));
vi.mock("@modelcontextprotocol/sdk/server/streamableHttp.js", () => ({
  StreamableHTTPServerTransport: vi.fn(function () {
    return {
      handleRequest: mocks.handleRequest,
      close: mocks.transportClose,
    };
  }),
}));

import { CallToolRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { McpController, argumentRefusal, bearerOf } from "./mcp.controller.js";
import { mcpToolInputs } from "@dm/schemas";

function deps(): { tokens: ReturnType<typeof vi.fn> } & Record<string, unknown> {
  return {
    tokens: { authenticate: vi.fn(async () => null) },
    search: { search: vi.fn(async () => []) },
    entities: { getBySlug: vi.fn(), list: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
    tags: { inventory: vi.fn(async () => []) },
    audit: { inventory: vi.fn(async () => ({ records: [], recordCount: 0, markerCount: 0 })) },
    proposals: { create: vi.fn(async () => ({ id: "p1" })) },
    annotations: { create: vi.fn(async () => ({ id: "a1" })) },
  };
}

function controller(d: ReturnType<typeof deps>): McpController {
  return new McpController(
    d.tokens as never,
    d.search as never,
    d.entities as never,
    d.tags as never,
    d.audit as never,
    d.proposals as never,
    d.annotations as never,
  );
}

function fakeRes(): Response & EventEmitter & { payload: unknown } {
  const res = new EventEmitter() as unknown as Response & EventEmitter & { payload: unknown };
  res.statusCode = 200;
  res.setHeader = vi.fn();
  res.status = vi.fn(function (code: number) {
    res.statusCode = code;
    return res;
  });
  res.json = vi.fn(function (payload: unknown) {
    res.payload = payload;
    return res;
  });
  return res;
}

function fakeReq(): Request & EventEmitter {
  const req = new EventEmitter() as unknown as Request & EventEmitter;
  req.method = "POST";
  Object.defineProperty(req, "path", { value: "/mcp" });
  (req as unknown as { body: unknown }).body = { jsonrpc: "2.0", id: 1 };
  return req;
}

const caller = (scope: McpCaller["scope"]): McpCaller => ({
  tokenId: "t1",
  accountId: "u1",
  scope,
});

describe("bearerOf", () => {
  it("reads the secret of a Bearer header", () => {
    expect(bearerOf("Bearer dmt_abc")).toBe("dmt_abc");
  });

  it("reads the scheme whatever its case, and keeps the secret as written", () => {
    for (const scheme of ["bearer", "BEARER", "Bearer", "bEaReR"]) {
      expect(bearerOf(`${scheme} dmt_AbC-_x`)).toBe("dmt_AbC-_x");
    }
  });

  it("refuses anything else", () => {
    expect(bearerOf(undefined)).toBeNull();
    expect(bearerOf("Bearer")).toBeNull();
    expect(bearerOf("Bearer ")).toBeNull();
    expect(bearerOf("Basic dmt_abc")).toBeNull();
    expect(bearerOf("Bearer a b")).toBeNull();
  });
});

describe("argumentRefusal", () => {
  it("names each offending argument in the documented payload", () => {
    const parsed = mcpToolInputs.search_records.safeParse({ query: "" });
    expect(argumentRefusal(parsed.error!).code).toBe("mcp_arguments_invalid");
    expect(argumentRefusal(parsed.error!).message).toMatch(/^query: /);
  });
});

describe("McpController", () => {
  let d: ReturnType<typeof deps>;

  /** A request carrying a Bearer credential. */
  const handle = (res = fakeRes()) =>
    controller(d).handle(fakeReq(), res, "Bearer dmt_token");

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.registered.length = 0;
    d = deps();
    d.tokens.authenticate.mockResolvedValue(caller("propose"));
  });

  it("refuses with 401 before any MCP handling when no token resolves", async () => {
    d.tokens.authenticate.mockResolvedValue(null);
    const res = fakeRes();
    await controller(d).handle(fakeReq(), res, "Bearer dmt_unknown");
    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.setHeader).toHaveBeenCalledWith("WWW-Authenticate", "Bearer");
    expect(mocks.handleRequest).not.toHaveBeenCalled();
    expect(mocks.registered).toEqual([]);
  });

  it("authenticates the presented secret and delegates to a stateless transport", async () => {
    const res = fakeRes();
    await controller(d).handle(fakeReq(), res, "Bearer dmt_propose_token");
    expect(d.tokens.authenticate).toHaveBeenCalledWith("dmt_propose_token");
    expect(mocks.connect).toHaveBeenCalledTimes(1);
    expect(mocks.handleRequest).toHaveBeenCalledTimes(1);
  });

  it("closes server and transport when the response closes", async () => {
    const res = fakeRes();
    await handle(res);
    res.emit("close");
    expect(mocks.transportClose).toHaveBeenCalledTimes(1);
    expect(mocks.serverClose).toHaveBeenCalledTimes(1);
  });

  it("registers exactly the seven tools with their input schemas", async () => {
    await handle();
    expect(mocks.registered.map((tool) => tool.name).sort()).toEqual([
      "annotate",
      "get_record",
      "list_missing",
      "list_tags",
      "list_type",
      "propose_modification",
      "search_records",
    ]);
    for (const tool of mocks.registered) {
      expect(tool.config.description).toEqual(expect.any(String));
      // The input schema IS the shared tool-input schema.
      expect(tool.config).toHaveProperty("inputSchema");
      expect(mcpToolInputs).toHaveProperty(tool.name);
    }
  });

  it("closes the list: adding an eighth name to the tool schemas breaks this test", () => {
    expect(Object.keys(mcpToolInputs)).toHaveLength(7);
  });

  it("answers tools/call itself: a schema refusal is the documented tool error", async () => {
    await handle();
    const [schema, handler] = mocks.setRequestHandler.mock.calls[0]!;
    expect(schema).toBe(CallToolRequestSchema);
    const answer = (await handler({
      method: "tools/call",
      params: { name: "search_records", arguments: { query: "" } },
    })) as Record<string, unknown>;
    expect(answer.isError).toBe(true);
    expect(JSON.parse((answer.content as Array<{ text: string }>)[0]!.text)).toMatchObject({
      code: "mcp_arguments_invalid",
      message: expect.stringMatching(/^query: /),
    });
    expect(d.search.search).not.toHaveBeenCalled();

    // An unknown tool is not a tool error but a refused call.
    await expect(
      handler({ method: "tools/call", params: { name: "nope", arguments: {} } }),
    ).rejects.toThrow(/not found/);
  });

  it("refuses a tool at the adapter — the first lock — before anything runs", async () => {
    d.tokens.authenticate.mockResolvedValue(caller("read"));
    await handle();
    const annotate = mocks.registered.find((tool) => tool.name === "annotate")!;
    const answer = await annotate.callback({ slug: "waterdeep", message: "A flag." });
    expect(answer.isError).toBe(true);
    expect(JSON.parse((answer.content as Array<{ text: string }>)[0]!.text)).toMatchObject({
      code: "mcp_scope_insufficient",
    });
    expect(d.annotations.create).not.toHaveBeenCalled();
    expect(d.entities.getBySlug).not.toHaveBeenCalled();
  });

  it("routes the write tools to the two creation services only", async () => {
    await handle();
    const byName = Object.fromEntries(mocks.registered.map((tool) => [tool.name, tool.callback]));

    await byName["propose_modification"]!({
      slug: "waterdeep",
      content: { title: "New" },
      justification: "why",
    });
    expect(d.proposals.create).toHaveBeenCalledWith(
      { slug: "waterdeep", content: { title: "New" }, justification: "why" },
      caller("propose"),
    );

    await byName["annotate"]!({ slug: "waterdeep", message: "A flag." });
    expect(d.annotations.create).toHaveBeenCalledWith(
      { slug: "waterdeep", message: "A flag." },
      caller("propose"),
    );

    // The boundary: nothing the adapter can call writes a record. The
    // read mocks answer something shaped, so only writes can fail.
    d.entities.getBySlug.mockResolvedValue({ slug: "waterdeep" });
    d.entities.list.mockResolvedValue([]);
    for (const tool of mocks.registered) {
      await tool.callback({ slug: "waterdeep", query: "w", type: "places", content: {}, justification: "w", message: "m" });
    }
    expect(d.entities.create).not.toHaveBeenCalled();
    expect(d.entities.update).not.toHaveBeenCalled();
    expect(d.entities.delete).not.toHaveBeenCalled();
  });

  it("returns a failed tool call as data (isError), not a failed request", async () => {
    d.entities.getBySlug.mockRejectedValue(new NotFoundException("Record 'nowhere' not found"));
    await handle();
    const getRecord = mocks.registered.find((tool) => tool.name === "get_record")!;
    const answer = await getRecord.callback({ slug: "nowhere" });
    expect(answer.isError).toBe(true);
    expect(JSON.parse((answer.content as Array<{ text: string }>)[0]!.text)).toMatchObject({
      message: "Record 'nowhere' not found",
    });
  });
});
