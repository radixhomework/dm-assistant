import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { Test, type TestingModule } from "@nestjs/testing";
import type { NestExpressApplication } from "@nestjs/platform-express";
import session from "express-session";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { envSchema, type Env } from "@dm/schemas";
import { AppModule } from "../app.module.js";
import { registerBodyParsers } from "../api/body-parsers.js";
import { SessionStore } from "../auth/session.store.js";
import { sessions } from "../database/schema.js";
import { MIGRATIONS_FOLDER } from "../database/migrate.js";
import { TEST_DATABASE_URL, testDb } from "../testing/test-db.js";
import { codeOf, send } from "../testing/gateway.js";
import { entryBytes, readTar } from "../testing/tar.js";
import {
  containerDumpCommand,
  inPostgresContainer,
  insideContainer,
  NO_PG_CONTAINER,
  pgContainerId,
} from "../testing/test-postgres.js";
import { emptyBucket, png, s3TestConfig, testBucket } from "../testing/test-s3.js";
import { sign } from "cookie-signature";
import { DUMP_ENTRY, MANIFEST_ENTRY } from "./archive.js";
import { DUMP_DATABASE, dumpDatabase } from "./dump.js";

/**
 * The backup endpoints over HTTP (on-demand-backup, task 4.2), on the
 * real module graph, the real store and the real session guard: an
 * administrator starts a backup on demand, reads it ready, downloads
 * its archive and deletes it; without a backup bucket nothing starts;
 * a `dm` account is refused on every route. The dump is the server
 * container's own pg_dump: container mode only, skips explicitly
 * elsewhere.
 */
const suite = pgContainerId !== null ? describe : describe.skip;
if (pgContainerId === null) {
  console.warn(`Backup endpoints: skipped — ${NO_PG_CONTAINER}`);
}

const ASSET_ID = "5e4d3c2b-1a09-4f8e-9d7c-6b5a4f3e2d1c";
const STAMP_LIKE = /^\d{8}T\d{9}Z$/u;

/** Boots the application on the test database, with the accounts of each role. */
async function boot(options: { bucket?: string }): Promise<{
  app: NestExpressApplication;
  moduleRef: TestingModule;
  port: number;
  adminCookie: string;
  dmCookie: string;
}> {
  await testDb.execute(sql`TRUNCATE asset_references, assets, folders, entities, sessions, users CASCADE`);
  const insert = (username: string, role: string) =>
    testDb.execute<{ id: string }>(sql`
      INSERT INTO users (email, display_name, password_hash, role, username)
      VALUES (${`${username}@example.com`}, ${username}, 'x', ${role}, ${username}) RETURNING id`);
  const [admin] = await insert("backup-admin", "admin");
  const [dm] = await insert("backup-dm", "dm");
  const env: Env = envSchema.parse({
    DATABASE_URL: TEST_DATABASE_URL,
    ...(options.bucket && s3TestConfig
      ? { ...s3TestConfig, S3_BUCKET: options.bucket, BACKUP_S3_BUCKET: `${options.bucket}-backups` }
      : { S3_ENDPOINT: "http://127.0.0.1:1" }),
    SESSION_SECRET: "dev-only-session-secret",
  });
  /** A session row for `userId`, and the cookie the browser would hold. */
  const sessionFor = async (userId: string): Promise<string> => {
    const sessionId = `sess-${crypto.randomUUID()}`;
    await testDb.insert(sessions).values({
      id: sessionId,
      userId,
      data: { userId, cookie: { httpOnly: true, path: "/", sameSite: "strict" } },
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    });
    return `dm.sid=s:${sign(sessionId, env.SESSION_SECRET)}`;
  };
  const adminCookie = await sessionFor(admin!.id);
  const dmCookie = await sessionFor(dm!.id);

  const moduleRef = await Test.createTestingModule({ imports: [AppModule.register(env)] })
    .overrideProvider(DUMP_DATABASE)
    .useValue((url: string) =>
      dumpDatabase(insideContainer(url), { command: containerDumpCommand() }),
    )
    .compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({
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
  return { app, moduleRef, port: (app.getHttpServer().address() as { port: number }).port, adminCookie, dmCookie };
}

const ROUTES: ReadonlyArray<readonly [method: string, path: string]> = [
  ["GET", "/api/admin/backups"],
  ["POST", "/api/admin/backups/manual"],
  ["GET", "/api/admin/backups/manual/20270102T100000000Z"],
  ["DELETE", "/api/admin/backups/manual/20270102T100000000Z"],
];

async function refusesEveryoneButAnAdministrator(port: number, dmCookie: string): Promise<void> {
  for (const [method, path] of ROUTES) {
    const refused = await send(port, { method, path, headers: { cookie: dmCookie } });
    expect(refused.status, `${method} ${path}`).toBe(403);
    // Nothing of the database left with the refusal.
    expect(refused.body.length).toBeLessThan(512);
    const anonymous = await send(port, { method, path });
    expect(anonymous.status, `${method} ${path}`).toBe(401);
  }
}

suite("Backup endpoints with a bucket (integration)", () => {
  let app: NestExpressApplication;
  let moduleRef: TestingModule;
  let port: number;
  let adminCookie: string;
  let dmCookie: string;
  let bucket: string;
  let client: S3Client | undefined;

  beforeAll(async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    bucket = testBucket("endpoints");
    if (s3TestConfig) {
      client = new S3Client({
        endpoint: s3TestConfig.S3_ENDPOINT,
        region: s3TestConfig.S3_REGION,
        forcePathStyle: true,
        credentials: {
          accessKeyId: s3TestConfig.S3_ACCESS_KEY,
          secretAccessKey: s3TestConfig.S3_SECRET_KEY,
        },
      });
      ({ app, moduleRef, port, adminCookie, dmCookie } = await boot({ bucket }));
      // The asset bucket is the operator's to create: here, through the
      // application's own store client.
      const { StorageService } = await import("../assets/storage.service.js");
      await moduleRef.get(StorageService).ensureBucket(bucket);
    }
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    if (client && bucket) {
      for (const name of [bucket, `${bucket}-backups`]) await emptyBucket(client, name);
      client.destroy();
    }
    vi.restoreAllMocks();
  }, 60_000);

  it("starts a backup on demand an administrator downloads then deletes", async () => {
    // Something in the database and the bucket for the archive to carry.
    await testDb.execute(
      sql`INSERT INTO settings (key, value) VALUES ('world_name', '"Ethoria"')
          ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    );
    const bytes = await png(16, 16);
    for (const name of ["original", "thumbnail.webp"]) {
      await client!.send(
        new PutObjectCommand({ Bucket: bucket, Key: `assets/${ASSET_ID}/${name}`, Body: bytes }),
      );
    }

    const started = await send(port, { method: "POST", path: "/api/admin/backups/manual", headers: { cookie: adminCookie } });
    expect(started.status).toBe(202);
    const stamp = (JSON.parse(started.body.toString("utf8")) as { stamp: string }).stamp;
    expect(stamp).toMatch(STAMP_LIKE);

    // The request answered at once; the tab reads the run, then its result.
    const state = async (): Promise<{ manual: Array<{ stamp: string; state: string; size?: number }>; lastRun: unknown }> =>
      JSON.parse(
        (await send(port, { method: "GET", path: "/api/admin/backups", headers: { cookie: adminCookie } })).body.toString("utf8"),
      );
    await vi.waitFor(
      async () => {
        expect((await state()).manual).toEqual([expect.objectContaining({ stamp, state: "ready" })]);
      },
      { timeout: 30_000, interval: 200 },
    );
    const listed = await state();
    expect(listed.lastRun).toBeNull();
    expect(listed.manual[0]!.size).toBeGreaterThan(0);

    const answer = await send(port, {
      method: "GET",
      path: `/api/admin/backups/manual/${stamp}`,
      headers: { cookie: adminCookie },
    });
    expect(answer.status).toBe(200);
    expect(answer.headers["content-type"]).toBe("application/x-tar");
    expect(answer.headers["content-disposition"]).toBe(`attachment; filename="dm-assistant-${stamp}.tar"`);
    expect(answer.headers["cache-control"]).toBe("no-store");
    const archive = answer.body;
    expect(archive.length).toBe(listed.manual[0]!.size);

    // What the archive holds: the manifest, a dump the documented restore
    // accepts, and every image under its key.
    const entries = readTar(archive);
    expect(entries.map((entry) => entry.name)).toEqual([
      MANIFEST_ENTRY,
      DUMP_ENTRY,
      `assets/${ASSET_ID}/original`,
      `assets/${ASSET_ID}/thumbnail.webp`,
    ]);
    const journal = JSON.parse(
      readFileSync(join(MIGRATIONS_FOLDER, "meta", "_journal.json"), "utf8"),
    ) as { entries: Array<{ tag: string }> };
    expect(JSON.parse(entryBytes(archive, entries[0]!).toString("utf8"))).toMatchObject({
      format: 1,
      kind: "manual",
      schema: journal.entries.at(-1)!.tag,
    });
    const list = await inPostgresContainer(["pg_restore", "--list"], entryBytes(archive, entries[1]!));
    expect(list.code).toBe(0);
    expect(list.stdout).toContain("TABLE DATA public settings");

    const removed = await send(port, { method: "DELETE", path: `/api/admin/backups/manual/${stamp}`, headers: { cookie: adminCookie } });
    expect(removed.status).toBe(204);
    expect((await state()).manual).toEqual([]);
    const gone = await send(port, { method: "GET", path: `/api/admin/backups/manual/${stamp}`, headers: { cookie: adminCookie } });
    expect(gone.status).toBe(404);
    expect(codeOf(gone)).toBe("backup_not_found");
  }, 90_000);

  it("refuses a second start while a backup runs, with its stable code", async () => {
    const { BackupsService } = await import("./backups.service.js");
    const { StorageService } = await import("../assets/storage.service.js");
    const storage = moduleRef.get(StorageService);
    // The run is held at its listing of the images: it is under way for
    // as long as the spec holds it.
    const listKeys = storage.listKeys.bind(storage);
    let held = false;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.spyOn(storage, "listKeys").mockImplementation(async (bucket: string) => {
      if (held) {
        held = false;
        await gate;
      }
      return listKeys(bucket);
    });
    held = true;
    const running = moduleRef.get(BackupsService).runBackup("manual");
    await vi.waitFor(() => expect(held).toBe(false));

    const refused = await send(port, { method: "POST", path: "/api/admin/backups/manual", headers: { cookie: adminCookie } });

    expect(refused.status).toBe(409);
    expect(codeOf(refused)).toBe("backup_running");
    release();
    expect((await running).status).toBe("ok");
  }, 60_000);

  it("refuses a dm account on every route, and an anonymous request", async () => {
    await refusesEveryoneButAnAdministrator(port, dmCookie);
  });
});

suite("Backup endpoints without a bucket (integration)", () => {
  let app: NestExpressApplication | undefined;
  let port = 0;
  let adminCookie = "";
  let dmCookie = "";

  beforeAll(async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const booted = await boot({});
    app = booted.app;
    port = booted.port;
    adminCookie = booted.adminCookie;
    dmCookie = booted.dmCookie;
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    vi.restoreAllMocks();
  }, 60_000);

  it("says that backups are off, and refuses to start one", async () => {
    const state = await send(port, { method: "GET", path: "/api/admin/backups", headers: { cookie: adminCookie } });
    expect(state.status).toBe(200);
    expect(JSON.parse(state.body.toString("utf8"))).toEqual({
      configured: false,
      lastRun: null,
      keep: 14,
      schedule: "0 3 * * *",
      manual: [],
    });

    const started = await send(port, { method: "POST", path: "/api/admin/backups/manual", headers: { cookie: adminCookie } });
    expect(started.status).toBe(412);
    expect(codeOf(started)).toBe("backup_not_configured");
  });

  it("refuses a dm account on every route, and an anonymous request", async () => {
    await refusesEveryoneButAnAdministrator(port, dmCookie);
  });
});
