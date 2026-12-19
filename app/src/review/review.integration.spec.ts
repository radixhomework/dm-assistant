import { request as httpRequest, type IncomingHttpHeaders } from "node:http";
import { sql } from "drizzle-orm";
import session from "express-session";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { sign } from "cookie-signature";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { envSchema, reviewListsSchema, type Env } from "@dm/schemas";
import { AppModule } from "../app.module.js";
import { registerBodyParsers } from "../api/body-parsers.js";
import { SessionStore } from "../auth/session.store.js";
import { sessions } from "../database/schema.js";
import { hashMcpTokenSecret } from "../mcp/mcp-tokens.service.js";
import { TEST_DATABASE_URL, testDb } from "../testing/test-db.js";

type Answer = { status: number; headers: IncomingHttpHeaders; body: string };

const ITEM = "6f1c0d1e-0000-4000-8000-000000000001";
const PROPOSE = "dmt_propose_token";

/** The six review routes (`state` is a query, not a route). */
const ROUTES: ReadonlyArray<readonly [method: string, path: string]> = [
  ["GET", "/api/review"],
  ["GET", "/api/review/counts"],
  ["GET", `/api/records/${ITEM}/review`],
  ["POST", `/api/review/proposals/${ITEM}/accept`],
  ["POST", `/api/review/proposals/${ITEM}/reject`],
  ["POST", `/api/review/annotations/${ITEM}/resolve`],
];

/**
 * The review over HTTP: the real module graph, the real session guard. A
 * decision is the DM's alone — no session, no decision, whatever
 * credential the request carries.
 */
describe("Review routes (integration)", () => {
  let app: NestExpressApplication;
  let port: number;
  let cookie: string | undefined;
  let userId: string;

  function send(
    method: string,
    path: string,
    options: { authorization?: string; body?: unknown } = {},
  ): Promise<Answer> {
    return new Promise((resolve, reject) => {
      const payload = options.body === undefined ? undefined : JSON.stringify(options.body);
      const headers: Record<string, string> = {
        accept: "application/json",
        ...(cookie === undefined ? {} : { cookie }),
        ...(options.authorization === undefined ? {} : { authorization: options.authorization }),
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

  function json(answer: Answer): Record<string, unknown> {
    return JSON.parse(answer.body) as Record<string, unknown>;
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

  async function seedProposal(): Promise<string> {
    const [row] = await testDb.execute<{ id: string }>(sql`
      INSERT INTO proposals (entity_id, content, justification, created_by)
      SELECT id, '{"title":"The Jewel of the North"}'::jsonb, 'why', ${userId}
      FROM entities WHERE slug = 'waterdeep'
      RETURNING id`);
    return row!.id;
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
    await testDb.execute(sql`TRUNCATE proposals, annotations, mcp_tokens, entities CASCADE`);
    await testDb.execute(sql`UPDATE users SET status = 'active' WHERE id = ${userId}`);
    await seedSession();
    await testDb.execute(
      sql`INSERT INTO entities (slug, type, perimeter, title, fields)
          VALUES ('waterdeep', 'places', 'world', 'Waterdeep', '{}')`,
    );
  });

  it("refuses every review route without a session", async () => {
    const signedIn = cookie;
    cookie = undefined;
    try {
      for (const [method, path] of ROUTES) {
        expect((await send(method, path)).status, `${method} ${path}`).toBe(401);
      }
      expect((await send("GET", "/api/review?state=decided")).status).toBe(401);
    } finally {
      cookie = signedIn;
    }
  });

  it("refuses a decision carried by a Bearer token alone", async () => {
    await testDb.execute(
      sql`INSERT INTO mcp_tokens (account_id, name, token_hash, scope, lifetime_days, expires_at)
          VALUES (${userId}, 'harness', ${hashMcpTokenSecret(PROPOSE)}, 'propose', 90, now() + interval '90 days')`,
    );
    const proposalId = await seedProposal();
    const signedIn = cookie;
    cookie = undefined;
    try {
      const answer = await send("POST", `/api/review/proposals/${proposalId}/accept`, {
        authorization: `Bearer ${PROPOSE}`,
      });
      expect(answer.status).toBe(401);
    } finally {
      cookie = signedIn;
    }
    const [proposal] = await testDb.execute<{ status: string }>(
      sql`SELECT status FROM proposals WHERE id = ${proposalId}`,
    );
    expect(proposal?.status).toBe("proposed");
  });

  it("serves the session: the empty lists, the counts and one record's review", async () => {
    const listed = await send("GET", "/api/review");
    expect(listed.status).toBe(200);
    expect(reviewListsSchema.parse(json(listed))).toEqual({ proposals: [], annotations: [] });
    expect(json(await send("GET", "/api/review/counts"))).toEqual({ proposals: 0, annotations: 0 });
    const record = await send("GET", "/api/records/waterdeep/review");
    expect(record.status).toBe(200);
    expect(json(record)).toEqual({ proposals: [], annotations: [] });
  });

  it("walks a proposal: listed, accepted, applied to the record, kept in the history", async () => {
    const proposalId = await seedProposal();

    const pending = reviewListsSchema.parse(json(await send("GET", "/api/review")));
    expect(pending.proposals).toHaveLength(1);
    expect(pending.proposals[0]).toMatchObject({
      id: proposalId,
      status: "proposed",
      record: { slug: "waterdeep", title: "Waterdeep" },
      decidedBy: null,
    });
    expect(json(await send("GET", "/api/review/counts"))).toEqual({ proposals: 1, annotations: 0 });

    const accepted = await send("POST", `/api/review/proposals/${proposalId}/accept`);
    expect(accepted.status).toBe(204);
    expect(accepted.body).toBe("");

    const [record] = await testDb.execute<{ title: string }>(
      sql`SELECT title FROM entities WHERE slug = 'waterdeep'`,
    );
    expect(record?.title).toBe("The Jewel of the North");
    expect(json(await send("GET", "/api/review/counts"))).toEqual({ proposals: 0, annotations: 0 });

    const decided = reviewListsSchema.parse(json(await send("GET", "/api/review?state=decided")));
    expect(decided.proposals[0]).toMatchObject({
      id: proposalId,
      status: "accepted",
      decidedBy: { id: userId },
    });
    const ofRecord = reviewListsSchema.parse(json(await send("GET", "/api/records/waterdeep/review")));
    expect(ofRecord.proposals.map((proposal) => proposal.id)).toEqual([proposalId]);
  });

  it("answers the stable codes: an unknown state, a malformed or unknown id, a second decision", async () => {
    expect(json(await send("GET", "/api/review?state=all"))).toMatchObject({ code: "invalid_query" });
    expect((await send("GET", "/api/review?state=all")).status).toBe(400);

    const malformed = await send("POST", "/api/review/proposals/not-a-uuid/accept");
    expect(malformed.status).toBe(404);
    expect(json(malformed)).toMatchObject({ code: "proposal_not_found" });

    const unknown = await send("POST", `/api/review/proposals/${ITEM}/reject`);
    expect(unknown.status).toBe(404);
    expect(json(unknown)).toMatchObject({ code: "proposal_not_found" });

    const proposalId = await seedProposal();
    expect((await send("POST", `/api/review/proposals/${proposalId}/reject`)).status).toBe(204);
    const twice = await send("POST", `/api/review/proposals/${proposalId}/accept`);
    expect(twice.status).toBe(409);
    expect(json(twice)).toMatchObject({ code: "proposal_already_decided" });
  });
});
