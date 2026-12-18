import { request as httpRequest, type IncomingHttpHeaders } from "node:http";
import { sql } from "drizzle-orm";
import session from "express-session";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { sign } from "cookie-signature";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { envSchema, type Env } from "@dm/schemas";
import { AppModule } from "../app.module.js";
import { registerBodyParsers } from "../api/body-parsers.js";
import { SessionStore } from "../auth/session.store.js";
import { sessions } from "../database/schema.js";
import { TEST_DATABASE_URL, testDb } from "../testing/test-db.js";
import { MCP_TOKEN_MINT_THROTTLE } from "./mcp-tokens.controller.js";
import { hashMcpTokenSecret } from "./mcp-tokens.service.js";

type Answer = { status: number; headers: IncomingHttpHeaders; body: string };
type RpcAnswer = {
  status: number;
  headers: IncomingHttpHeaders;
  result: Record<string, unknown>;
  error: Record<string, unknown> | undefined;
};

const SEVEN_TOOLS = [
  "annotate",
  "get_record",
  "list_missing",
  "list_tags",
  "list_type",
  "propose_modification",
  "search_records",
];

/**
 * The MCP mount end to end: the real module graph, the real stateless
 * transport, the real token authentication — over HTTP, with the
 * JSON-RPC requests a harness sends.
 */
describe("MCP server (integration)", () => {
  let app: NestExpressApplication;
  let port: number;
  let cookie: string;
  let userId: string;

  function send(
    method: string,
    path: string,
    options: { token?: string; authorization?: string; body?: unknown } = {},
  ): Promise<Answer> {
    return new Promise((resolve, reject) => {
      const payload = options.body === undefined ? undefined : JSON.stringify(options.body);
      const headers: Record<string, string> = {
        accept: "application/json, text/event-stream",
        cookie,
        ...(options.authorization !== undefined
          ? { authorization: options.authorization }
          : options.token
            ? { authorization: `Bearer ${options.token}` }
            : {}),
        ...(payload
          ? {
              "content-type": "application/json",
              "content-length": String(Buffer.byteLength(payload)),
            }
          : {}),
      };
      const req = httpRequest({ host: "127.0.0.1", port, method, path, headers }, (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (part: string) => (body += part));
        res.on("end", () =>
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body }),
        );
      });
      req.on("error", reject);
      if (payload) req.write(payload);
      req.end();
    });
  }

  async function rpc(
    token: string | undefined,
    method: string,
    params: unknown = {},
    authorization?: string,
  ): Promise<RpcAnswer> {
    const answer = await send(
      "POST",
      "/mcp",
      { token, authorization, body: { jsonrpc: "2.0", id: 1, method, params } },
    );
    let parsed: Record<string, unknown> = {};
    if (answer.headers["content-type"]?.includes("application/json")) {
      parsed = JSON.parse(answer.body) as Record<string, unknown>;
    }
    return {
      status: answer.status,
      headers: answer.headers,
      result: parsed.result as Record<string, unknown>,
      error: parsed.error as Record<string, unknown> | undefined,
    };
  }

  /** The text payload of a tool call, parsed — what the harness reads. */
  function dataOf(result: Record<string, unknown>): unknown {
    const content = result.content as Array<{ type: string; text: string }>;
    return JSON.parse(content[0]!.text);
  }

  async function call(token: string, name: string, args: unknown = {}): Promise<RpcAnswer> {
    return rpc(token, "tools/call", { name, arguments: args });
  }

  const READ = "dmt_read_token";
  const ANNOTATE = "dmt_annotate_token";
  const PROPOSE = "dmt_propose_token";

  async function seedTokens(): Promise<void> {
    const rows = [
      ["read", READ],
      ["annotate", ANNOTATE],
      ["propose", PROPOSE],
    ];
    for (const [scope, secret] of rows) {
      await testDb.execute(
        sql`INSERT INTO mcp_tokens (account_id, name, token_hash, scope, lifetime_days, expires_at)
            VALUES (${userId}, ${scope}, ${hashMcpTokenSecret(secret)}, ${scope}, 90, now() + interval '90 days')`,
      );
    }
  }

  async function seedRecord(): Promise<void> {
    await testDb.execute(
      sql`INSERT INTO entities (slug, type, perimeter, title, tags, fields) VALUES
        ('waterdeep', 'places', 'world', 'Waterdeep', '{voyage}',
         '{"public_description": "[TO BE SPECIFIED: founding date]"}'),
        ('neverwinter', 'places', 'world', 'Neverwinter', '{}', '{}')`,
    );
  }

  async function storedRecord(): Promise<Record<string, unknown>> {
    const [row] = await testDb.execute(sql`SELECT to_jsonb(e) AS row FROM entities e WHERE slug = 'waterdeep'`);
    return row!.row as Record<string, unknown>;
  }

  /** A fresh session row for the seeded user — the cookie the browser
   * would have received (signed like express-session signs it). */
  async function seedSession(): Promise<void> {
    const sessionId = `sess-${crypto.randomUUID()}`;
    await testDb.insert(sessions).values({
      id: sessionId,
      userId,
      data: { userId, cookie: { httpOnly: true, path: "/", sameSite: "strict" } },
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    });
    const env: Env = envSchema.parse({ DATABASE_URL: TEST_DATABASE_URL });
    cookie = `dm.sid=s:${sign(sessionId, env.SESSION_SECRET)}`;
  }

  beforeAll(async () => {
    // users too: the fixed `dm` account is inserted here, so a rerun on
    // a kept database must not meet the one of the previous run.
    await testDb.execute(sql`TRUNCATE proposals, annotations, mcp_tokens, users CASCADE`);
    const [user] = await testDb.execute<{ id: string }>(sql`
      INSERT INTO users (email, display_name, password_hash, role, username)
      VALUES ('dm@example.com', 'DM', 'x', 'dm', 'dm') RETURNING id
    `);
    userId = user!.id;
    await seedSession();
    const env: Env = envSchema.parse({ DATABASE_URL: TEST_DATABASE_URL });
    app = await NestFactory.create<NestExpressApplication>(AppModule.register(env), {
      logger: false,
      bodyParser: false,
    });
    registerBodyParsers(app);
    app.use(
      session({
        name: "dm.sid",
        secret: env.SESSION_SECRET,
        resave: false,
        saveUninitialized: false,
        store: app.get(SessionStore, { strict: false }),
      }),
    );
    await app.listen(0, "127.0.0.1");
    port = (app.getHttpServer().address() as { port: number }).port;
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(async () => {
    await testDb.execute(
      sql`TRUNCATE proposals, annotations, mcp_tokens, entities, sessions CASCADE`,
    );
    // The seeded user persists across specs: a status set by one test
    // (blocked) must not leak into the next.
    await testDb.execute(sql`UPDATE users SET status = 'active' WHERE id = ${userId}`);
    await seedSession();
  });

  it("refuses a request without a usable Bearer credential", async () => {
    for (const authorization of [undefined, "Bearer", "Basic abc", "Bearer ", "Bearer a b"]) {
      expect((await rpc(undefined, "tools/list", {}, authorization)).status).toBe(401);
    }
    const refused = await rpc(undefined, "tools/list", {}, undefined);
    expect(refused.status).toBe(401);
    expect(refused.headers["www-authenticate"]).toBe("Bearer");
  });

  it("refuses an unknown token", async () => {
    await seedTokens();
    expect((await rpc("dmt_unknown", "tools/list")).status).toBe(401);
  });

  it("reads the Bearer scheme whatever its case", async () => {
    await seedTokens();
    expect((await rpc(undefined, "tools/list", {}, `bearer ${READ}`)).status).toBe(200);
    expect((await rpc(undefined, "tools/list", {}, `BEARER ${READ}`)).status).toBe(200);
  });

  it("refuses a revoked token from the next request on", async () => {
    await seedTokens();
    expect((await rpc(READ, "tools/list")).status).toBe(200);
    await testDb.execute(
      sql`UPDATE mcp_tokens SET revoked_at = now() WHERE scope = 'read'`,
    );
    expect((await rpc(READ, "tools/list")).status).toBe(401);
    // The other tokens are unaffected.
    expect((await rpc(ANNOTATE, "tools/list")).status).toBe(200);
  });

  it("refuses every token of a blocked account", async () => {
    await seedTokens();
    await testDb.execute(sql`UPDATE users SET status = 'blocked' WHERE id = ${userId}`);
    for (const secret of [READ, ANNOTATE, PROPOSE]) {
      expect((await rpc(secret, "tools/list")).status).toBe(401);
    }
  });

  it("initializes without a session id and answers in JSON", async () => {
    await seedTokens();
    const answer = await rpc(READ, "initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "spec", version: "0" },
    });
    expect(answer.status).toBe(200);
    expect(answer.headers["content-type"]).toContain("application/json");
    expect(answer.headers["mcp-session-id"]).toBeUndefined();
    expect(answer.result.serverInfo).toEqual({ name: "dm-assistant", version: "0.0.0" });
  });

  it("answers tools/list without any prior initialize on a connection", async () => {
    await seedTokens();
    // Every request above is a fresh connection: this call never
    // initialized anything, and it is answered like any other.
    const answer = await rpc(READ, "tools/list");
    expect(answer.status).toBe(200);
    const names = (answer.result.tools as Array<{ name: string }>)
      .map((tool) => tool.name)
      .sort();
    expect(names).toEqual(SEVEN_TOOLS);
    expect(answer.error).toBeUndefined();
  });

  it("marks the read tools read-only and the two write tools not", async () => {
    await seedTokens();
    const tools = (await rpc(READ, "tools/list")).result.tools as Array<{
      name: string;
      annotations?: { readOnlyHint?: boolean };
    }>;
    const byName = Object.fromEntries(tools.map((tool) => [tool.name, tool.annotations]));
    expect(byName["get_record"]).toEqual({ readOnlyHint: true });
    expect(byName["annotate"]).toEqual({ readOnlyHint: false });
    expect(byName["propose_modification"]).toEqual({ readOnlyHint: false });
  });

  it("searches like the application's search, with the type filter", async () => {
    await seedTokens();
    await seedRecord();
    const search = await call(READ, "search_records", { query: "waterdeep" });
    expect((dataOf(search.result) as Array<{ slug: string; snippet: string }>).map((hit) => hit.slug)).toEqual([
      "waterdeep",
    ]);
    expect((dataOf(search.result) as Array<{ snippet?: string }>)[0]).toHaveProperty("title", "Waterdeep");

    const filtered = await call(READ, "search_records", { query: "waterdeep", type: "campaign" });
    expect(dataOf(filtered.result)).toEqual([]);

    const none = await call(READ, "search_records", { query: "zzz-no-such-term" });
    expect(dataOf(none.result)).toEqual([]);
  });

  it("returns one record's fields, and an error for an unknown slug", async () => {
    await seedTokens();
    await seedRecord();
    const record = await call(READ, "get_record", { slug: "waterdeep" });
    expect(record.result.isError).toBeUndefined();
    expect(dataOf(record.result)).toEqual({
      slug: "waterdeep",
      type: "places",
      perimeter: "world",
      title: "Waterdeep",
      tags: ["voyage"],
      fields: { public_description: "[TO BE SPECIFIED: founding date]" },
    });

    const unknown = await call(READ, "get_record", { slug: "nowhere" });
    expect(unknown.status).toBe(200);
    expect(unknown.result.isError).toBe(true);
    expect(dataOf(unknown.result)).toMatchObject({ message: expect.stringContaining("nowhere") });
  });

  it("lists a type's records as summaries, and errors on an unknown type", async () => {
    await seedTokens();
    await seedRecord();
    const listed = await call(READ, "list_type", { type: "places" });
    const summaries = dataOf(listed.result) as Array<{ slug: string; fields?: unknown }>;
    expect(summaries.map((summary) => summary.slug)).toEqual(["neverwinter", "waterdeep"]);
    expect(summaries.every((summary) => summary.fields === undefined)).toBe(true);

    const unknown = await call(READ, "list_type", { type: "dragons" });
    expect(unknown.result.isError).toBe(true);
    expect(dataOf(unknown.result)).toMatchObject({ message: expect.stringContaining("dragons") });
  });

  it("returns the tag inventory and the gap inventory", async () => {
    await seedTokens();
    await seedRecord();
    const tags = await call(READ, "list_tags");
    expect(dataOf(tags.result)).toEqual([{ tag: "voyage", count: 1 }]);

    const missing = await call(READ, "list_missing");
    const inventory = dataOf(missing.result) as {
      records: Array<{ slug: string; markers: unknown }>;
      recordCount: number;
      markerCount: number;
    };
    expect(inventory.recordCount).toBe(1);
    expect(inventory.markerCount).toBe(1);
    expect(inventory.records[0]).toMatchObject({
      slug: "waterdeep",
      markers: [{ fieldKey: "public_description", note: "founding date" }],
    });
  });

  it("reports invalid arguments as a tool error, without running the query", async () => {
    await seedTokens();
    const invalid = await call(READ, "search_records", { query: "" });
    expect(invalid.status).toBe(200);
    // The SDK refuses the call before the handler runs: a tool error
    // naming the invalid arguments, and no result data.
    expect(invalid.result.isError).toBe(true);
    const text = (invalid.result.content as Array<{ text: string }>)[0]!.text;
    // The refusal carries the documented payload, readable as JSON by
    // the harness like any other tool error.
    expect(invalid.result.isError).toBe(true);
    expect(JSON.parse(text)).toMatchObject({
      code: "mcp_arguments_invalid",
      message: expect.stringContaining("query"),
    });
    expect(invalid.result.structuredContent).toBeUndefined();
  });

  it("refuses annotate for a read-only token and creates nothing", async () => {
    await seedTokens();
    await seedRecord();
    const answer = await call(READ, "annotate", { slug: "waterdeep", message: "A flag." });
    expect(answer.status).toBe(200);
    expect(answer.result.isError).toBe(true);
    expect(dataOf(answer.result)).toMatchObject({ code: "mcp_scope_insufficient" });
    expect((await testDb.execute(sql`SELECT id FROM annotations`)).length).toBe(0);
  });

  it("refuses propose for an annotate-scoped token and creates nothing", async () => {
    await seedTokens();
    await seedRecord();
    const answer = await call(ANNOTATE, "propose_modification", {
      slug: "waterdeep",
      content: { title: "Waterdeep!" },
      justification: "why",
    });
    expect(answer.result.isError).toBe(true);
    expect(dataOf(answer.result)).toMatchObject({ code: "mcp_scope_insufficient" });
    expect((await testDb.execute(sql`SELECT id FROM proposals`)).length).toBe(0);
  });

  it("annotates with the annotate scope and leaves the record untouched", async () => {
    await seedTokens();
    await seedRecord();
    const before = await storedRecord();
    const answer = await call(ANNOTATE, "annotate", {
      slug: "waterdeep",
      message: "The founding date differs from the nations record.",
    });
    expect(answer.result.isError).toBeUndefined();
    expect(dataOf(answer.result)).toMatchObject({
      kind: "coherence",
      message: "The founding date differs from the nations record.",
      resolvedAt: null,
    });
    expect(await storedRecord()).toEqual(before);
    // The levels are cumulative: the propose token annotates too.
    const byPropose = await call(PROPOSE, "annotate", { slug: "waterdeep", message: "Another." });
    expect(byPropose.result.isError).toBeUndefined();
  });

  it("proposes with the propose scope, reports the identifier, leaves the record untouched", async () => {
    await seedTokens();
    await seedRecord();
    const before = await storedRecord();
    const answer = await call(PROPOSE, "propose_modification", {
      slug: "waterdeep",
      content: { fields: { public_description: "The Jewel of the North." } },
      justification: "The text contradicts the nations record.",
    });
    expect(answer.result.isError).toBeUndefined();
    const proposal = dataOf(answer.result) as { id: string; status: string };
    expect(proposal.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(proposal.status).toBe("proposed");
    expect(await storedRecord()).toEqual(before);
  });

  it("reports a refused proposal as a tool error naming the offending key", async () => {
    await seedTokens();
    await seedRecord();
    const answer = await call(PROPOSE, "propose_modification", {
      slug: "waterdeep",
      content: { fields: { bogus: "x" } },
      justification: "why",
    });
    expect(answer.result.isError).toBe(true);
    expect(dataOf(answer.result)).toMatchObject({
      code: "fields_invalid",
      issues: [{ path: "bogus" }],
    });
    expect((await testDb.execute(sql`SELECT id FROM proposals`)).length).toBe(0);
  });

  // Last on purpose: it spends the whole address budget of `/mcp`.
  it("rate-limits /mcp per client address: 429 past the limit, before MCP handling", async () => {
    await seedTokens();
    // The spec's own requests count towards the same address budget;
    // keep sending a valid request until the limiter answers.
    let status = 200;
    for (let i = 0; i < 130 && status !== 429; i++) {
      status = (await rpc(READ, "tools/list")).status;
    }
    expect(status).toBe(429);
    // The application's own API is not limited: the opt-in guard skips
    // routes without @Throttle.
    expect((await send("GET", "/api/health")).status).toBe(200);
  });
});

describe("MCP token endpoints (integration)", () => {
  let app: NestExpressApplication;
  let port: number;
  let alice: { id: string; cookie: string };
  let bob: { id: string; cookie: string };

  function send(
    method: string,
    path: string,
    options: { cookie?: string; body?: unknown } = {},
  ): Promise<{ status: number; body: Record<string, unknown> | Array<unknown> | null }> {
    return new Promise((resolve, reject) => {
      const payload = options.body === undefined ? undefined : JSON.stringify(options.body);
      const req = httpRequest(
        {
          host: "127.0.0.1",
          port,
          method,
          path,
          headers: {
            accept: "application/json",
            ...(options.cookie ? { cookie: options.cookie } : {}),
            ...(payload
              ? {
                  "content-type": "application/json",
                  "content-length": String(Buffer.byteLength(payload)),
                }
              : {}),
          },
        },
        (res) => {
          let body = "";
          res.setEncoding("utf8");
          res.on("data", (part: string) => (body += part));
          res.on("end", () => {
            resolve({
              status: res.statusCode ?? 0,
              body: body ? (JSON.parse(body) as Record<string, unknown>) : null,
            });
          });
        },
      );
      req.on("error", reject);
      if (payload) req.write(payload);
      req.end();
    });
  }

  async function seedAccount(username: string): Promise<{ id: string; cookie: string }> {
    const [user] = await testDb.execute<{ id: string }>(sql`
      INSERT INTO users (email, display_name, password_hash, role, username)
      VALUES (${`${username}@instance.local`}, ${username}, 'x', 'dm', ${username})
      RETURNING id
    `);
    const sessionId = `sess-${crypto.randomUUID()}`;
    await testDb.insert(sessions).values({
      id: sessionId,
      userId: user!.id,
      data: { userId: user!.id, cookie: { httpOnly: true, path: "/", sameSite: "strict" } },
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    });
    const env: Env = envSchema.parse({ DATABASE_URL: TEST_DATABASE_URL });
    return { id: user!.id, cookie: `dm.sid=s:${sign(sessionId, env.SESSION_SECRET)}` };
  }

  beforeAll(async () => {
    await testDb.execute(sql`TRUNCATE proposals, annotations, mcp_tokens CASCADE`);
    const env: Env = envSchema.parse({ DATABASE_URL: TEST_DATABASE_URL });
    app = await NestFactory.create<NestExpressApplication>(AppModule.register(env), {
      logger: false,
      bodyParser: false,
    });
    registerBodyParsers(app);
    app.use(
      session({
        name: "dm.sid",
        secret: env.SESSION_SECRET,
        resave: false,
        saveUninitialized: false,
        store: app.get(SessionStore, { strict: false }),
      }),
    );
    await app.listen(0, "127.0.0.1");
    port = (app.getHttpServer().address() as { port: number }).port;
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(async () => {
    await testDb.execute(sql`TRUNCATE proposals, annotations, mcp_tokens, sessions, users CASCADE`);
    alice = await seedAccount("alice");
    bob = await seedAccount("bob");
  });

  it("requires a session", async () => {
    expect((await send("GET", "/api/account/mcp-tokens")).status).toBe(401);
    expect((await send("POST", "/api/account/mcp-tokens", { body: {} })).status).toBe(401);
  });

  it("returns the secret at creation only", async () => {
    const created = await send("POST", "/api/account/mcp-tokens", {
      cookie: alice.cookie,
      body: { name: "claude", scope: "read", lifetimeDays: 90 },
    });
    expect(created.status).toBe(201);
    const token = created.body as { secret: string; name: string; scope: string; revokedAt: null };
    expect(token.secret).toMatch(/^dmt_[A-Za-z0-9_-]{43}$/);

    const listed = await send("GET", "/api/account/mcp-tokens", { cookie: alice.cookie });
    expect(listed.body).toEqual([
      expect.objectContaining({ id: expect.any(String), name: "claude", scope: "read", revokedAt: null }),
    ]);
    expect(JSON.stringify(listed.body)).not.toContain(token.secret);
  });

  it("shows each account only its own tokens", async () => {
    const created = await send("POST", "/api/account/mcp-tokens", {
      cookie: alice.cookie,
      body: { name: "mine", scope: "propose", lifetimeDays: 30 },
    });
    expect(created.status).toBe(201);
    const listed = await send("GET", "/api/account/mcp-tokens", { cookie: bob.cookie });
    expect(listed.body).toEqual([]);
  });

  /** The status /mcp answers to a tools/list carrying `secret`. */
  function mcpStatus(secret: string): Promise<number> {
    return new Promise<number>((resolve, reject) => {
      const payload = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" });
      const req = httpRequest(
        {
          host: "127.0.0.1",
          port,
          method: "POST",
          path: "/mcp",
          headers: {
            authorization: `Bearer ${secret}`,
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
            "content-length": String(Buffer.byteLength(payload)),
          },
        },
        (res) => {
          res.resume();
          res.on("end", () => resolve(res.statusCode ?? 0));
        },
      );
      req.on("error", reject);
      req.write(payload);
      req.end();
    });
  }

  async function mint(
    cookie: string,
    body: Record<string, unknown> = { name: "claude", scope: "read", lifetimeDays: 30 },
  ): Promise<{ id: string; secret: string }> {
    const created = await send("POST", "/api/account/mcp-tokens", { cookie, body });
    expect(created.status).toBe(201);
    return created.body as { id: string; secret: string };
  }

  it("revokes an owned token and /mcp refuses it", async () => {
    const created = await mint(alice.cookie);

    expect((await send("POST", `/api/account/mcp-tokens/${created.id}/revoke`, { cookie: bob.cookie })).status).toBe(404);

    const revoked = await send("POST", `/api/account/mcp-tokens/${created.id}/revoke`, { cookie: alice.cookie });
    expect(revoked.status).toBe(204);
    const listed = (await send("GET", "/api/account/mcp-tokens", { cookie: alice.cookie })).body as Array<{
      revokedAt: string | null;
      state: string;
    }>;
    expect(listed[0]?.revokedAt).not.toBeNull();
    expect(listed[0]?.state).toBe("revoked");
    expect(await mcpStatus(created.secret)).toBe(401);
  });

  it("rotates a token: the previous secret dies, the new one works, the expiry restarts", async () => {
    const created = await mint(alice.cookie);
    expect(await mcpStatus(created.secret)).toBe(200);

    const rotated = await send("POST", `/api/account/mcp-tokens/${created.id}/rotate`, { cookie: alice.cookie });
    expect(rotated.status).toBe(201);
    const body = rotated.body as { secret: string; state: string; expiresAt: string };
    expect(body.secret).toMatch(/^dmt_[A-Za-z0-9_-]{43}$/);
    expect(body.secret).not.toBe(created.secret);
    expect(body.state).toBe("active");

    expect(await mcpStatus(created.secret)).toBe(401);
    expect(await mcpStatus(body.secret)).toBe(200);
    expect((await send("POST", `/api/account/mcp-tokens/${created.id}/rotate`, { cookie: bob.cookie })).status).toBe(404);
  });

  it("refuses the rotation of a revoked token", async () => {
    const created = await mint(alice.cookie);
    await send("POST", `/api/account/mcp-tokens/${created.id}/revoke`, { cookie: alice.cookie });
    const refused = await send("POST", `/api/account/mcp-tokens/${created.id}/rotate`, { cookie: alice.cookie });
    expect(refused.status).toBe(409);
  });

  it("refuses /mcp for an expired token", async () => {
    const created = await mint(alice.cookie);
    await testDb.execute(
      sql`UPDATE mcp_tokens SET expires_at = now() - interval '1 second' WHERE id = ${created.id}`,
    );
    expect(await mcpStatus(created.secret)).toBe(401);
    expect(
      ((await send("GET", "/api/account/mcp-tokens", { cookie: alice.cookie })).body as Array<{ state: string }>)[0]?.state,
    ).toBe("expired");

    // Rotation brings it back.
    const rotated = await send("POST", `/api/account/mcp-tokens/${created.id}/rotate`, { cookie: alice.cookie });
    expect(rotated.status).toBe(201);
    expect(await mcpStatus((rotated.body as { secret: string }).secret)).toBe(200);
  });

  it("deletes an owned token of any state: gone from the list, refused by /mcp", async () => {
    const created = await mint(alice.cookie);
    expect((await send("DELETE", `/api/account/mcp-tokens/${created.id}`, { cookie: bob.cookie })).status).toBe(404);

    expect((await send("DELETE", `/api/account/mcp-tokens/${created.id}`, { cookie: alice.cookie })).status).toBe(204);
    expect((await send("GET", "/api/account/mcp-tokens", { cookie: alice.cookie })).body).toEqual([]);
    expect(await mcpStatus(created.secret)).toBe(401);
    expect((await send("DELETE", `/api/account/mcp-tokens/${created.id}`, { cookie: alice.cookie })).status).toBe(404);
  });

  it("answers not found to a malformed token id, on every token route", async () => {
    // A string that is not a UUID never reaches the UUID-column
    // comparison, which the database would refuse.
    for (const [method, path] of [
      ["POST", "/api/account/mcp-tokens/not-a-uuid/revoke"],
      ["POST", "/api/account/mcp-tokens/not-a-uuid/rotate"],
      ["DELETE", "/api/account/mcp-tokens/not-a-uuid"],
    ]) {
      const answer = await send(method, path, { cookie: alice.cookie });
      expect(answer.status).toBe(404);
      expect(answer.body).toMatchObject({ code: "mcp_token_not_found" });
    }
  });

  it("refuses an invalid creation payload", async () => {
    const refused = await send("POST", "/api/account/mcp-tokens", {
      cookie: alice.cookie,
      body: { name: "  ", scope: "admin" },
    });
    expect(refused.status).toBe(400);
    expect(refused.body).toMatchObject({ code: "mcp_token_invalid" });
  });

  it("limits minting per account: an account behind the same address keeps its own budget", async () => {
    // Last on purpose: a dedicated account spends the mint budget.
    const carol = await seedAccount("carol");
    const create = (cookie: string) =>
      send("POST", "/api/account/mcp-tokens", {
        cookie,
        body: { name: "many", scope: "read", lifetimeDays: 1 },
      });
    const statuses = [];
    for (let i = 0; i < MCP_TOKEN_MINT_THROTTLE.default.limit; i++) {
      statuses.push((await create(carol.cookie)).status);
    }
    expect(statuses).toEqual(statuses.map(() => 201));
    // Past the limit, the same account is answered 429…
    expect((await create(carol.cookie)).status).toBe(429);
    // … from the same address as another account, which mints freely.
    expect((await create(bob.cookie)).status).toBe(201);
  });
});
