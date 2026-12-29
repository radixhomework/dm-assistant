import { Test } from "@nestjs/testing";
import type { NestExpressApplication } from "@nestjs/platform-express";
import session from "express-session";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { envSchema, type Env } from "@dm/schemas";
import { AppModule } from "../app.module.js";
import { registerBodyParsers } from "../api/body-parsers.js";
import { SessionStore } from "../auth/session.store.js";
import { sessions } from "../database/schema.js";
import { TEST_DATABASE_URL, testDb } from "../testing/test-db.js";
import { send } from "../testing/gateway.js";
import {
  containerDumpCommand,
  inPostgresContainer,
  insideContainer,
  NO_PG_CONTAINER,
  pgContainerId,
} from "../testing/test-postgres.js";
import { DUMP_DATABASE, dumpDatabase } from "./dump.js";
import { sign } from "cookie-signature";

/**
 * The backup endpoints over HTTP (task 6.1), on the real module graph and
 * the real session guard: the administrator downloads a dump of the
 * database as it stands, and a `dm` account is refused on both routes.
 * The dump is the server container's own pg_dump: container mode only,
 * skips explicitly elsewhere.
 */
const suite = pgContainerId !== null ? describe : describe.skip;
if (pgContainerId === null) {
  console.warn(`Backup endpoints: skipped — ${NO_PG_CONTAINER}`);
}

suite("Backup endpoints (integration)", () => {
  let app: NestExpressApplication;
  let port: number;
  let adminCookie: string;
  let dmCookie: string;

  /** A session row for `userId`, and the cookie the browser would hold. */
  async function sessionFor(userId: string, secret: string): Promise<string> {
    const sessionId = `sess-${crypto.randomUUID()}`;
    await testDb.insert(sessions).values({
      id: sessionId,
      userId,
      data: { userId, cookie: { httpOnly: true, path: "/", sameSite: "strict" } },
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    });
    return `dm.sid=s:${sign(sessionId, secret)}`;
  }

  beforeAll(async () => {
    await testDb.execute(
      sql`TRUNCATE asset_references, assets, folders, entities, sessions, users CASCADE`,
    );
    const insert = (username: string, role: string) =>
      testDb.execute<{ id: string }>(sql`
        INSERT INTO users (email, display_name, password_hash, role, username)
        VALUES (${`${username}@example.com`}, ${username}, 'x', ${role}, ${username}) RETURNING id`);
    const [admin] = await insert("backup-admin", "admin");
    const [dm] = await insert("backup-dm", "dm");
    // No backup bucket, no store: the download depends on neither.
    const env: Env = envSchema.parse({
      DATABASE_URL: TEST_DATABASE_URL,
      S3_ENDPOINT: "http://127.0.0.1:1",
      SESSION_SECRET: "dev-only-session-secret",
    });
    adminCookie = await sessionFor(admin!.id, env.SESSION_SECRET);
    dmCookie = await sessionFor(dm!.id, env.SESSION_SECRET);

    const moduleRef = await Test.createTestingModule({ imports: [AppModule.register(env)] })
      .overrideProvider(DUMP_DATABASE)
      .useValue((url: string) =>
        dumpDatabase(insideContainer(url), { command: containerDumpCommand() }),
      )
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({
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
    await app.init();
    await app.listen(0, "127.0.0.1");
    port = (app.getHttpServer().address() as { port: number }).port;
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    await testDb.execute(sql`DELETE FROM settings WHERE key = 'world_name'`);
  }, 60_000);

  it("tells an administrator that backups are off and that no run happened", async () => {
    const answer = await send(port, {
      method: "GET",
      path: "/api/admin/backups",
      headers: { cookie: adminCookie },
    });
    expect(answer.status).toBe(200);
    expect(JSON.parse(answer.body.toString("utf8"))).toEqual({
      configured: false,
      lastRun: null,
      keep: 14,
      schedule: "0 3 * * *",
    });
  });

  it("streams a dump of the live database as an attachment", async () => {
    // Something in the database for the dump to carry.
    await testDb.execute(
      sql`INSERT INTO settings (key, value) VALUES ('world_name', '"Ethoria"')
          ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    );
    const answer = await send(port, {
      method: "GET",
      path: "/api/admin/backups/database",
      headers: { cookie: adminCookie },
    });
    expect(answer.status).toBe(200);
    expect(answer.headers["content-type"]).toBe("application/octet-stream");
    expect(answer.headers["content-disposition"]).toMatch(
      /^attachment; filename="dm-assistant-\d{8}T\d{9}Z\.dump"$/,
    );
    expect(answer.headers["cache-control"]).toBe("no-store");
    expect(answer.body.subarray(0, 5).toString("latin1")).toBe("PGDMP");

    // A dump the documented restore accepts, holding the database as it stands.
    const list = await inPostgresContainer(["pg_restore", "--list"], answer.body);
    expect(list.code).toBe(0);
    expect(list.stdout).toContain("TABLE DATA public settings");
  }, 60_000);

  it("refuses a dm account on both routes", async () => {
    for (const path of ["/api/admin/backups", "/api/admin/backups/database"]) {
      const answer = await send(port, { method: "GET", path, headers: { cookie: dmCookie } });
      expect(answer.status, path).toBe(403);
      // Nothing of the database left with the refusal.
      expect(answer.body.length).toBeLessThan(512);
    }
  });

  it("refuses an anonymous request", async () => {
    const answer = await send(port, { method: "GET", path: "/api/admin/backups" });
    expect(answer.status).toBe(401);
  });
});
