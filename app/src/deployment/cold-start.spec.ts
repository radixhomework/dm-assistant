import { spawn, type ChildProcess } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEST_DATABASE_URL, testClient } from "../testing/test-db.js";

/**
 * A cold start (migrate-at-startup change): the built application —
 * `dist/main.js`, the file the image runs — started as its own process
 * against a database that carries no migration. It must bring that
 * database up to date and answer its setup: an instance used to come up
 * on an empty database and answer 500 to both bootstrap routes. The
 * spec needs a built application and a test database; without either it
 * fails, like every database-backed spec.
 */
const PORT = 3961;
const MAIN = fileURLToPath(new URL("../../dist/main.js", import.meta.url));
const WIZARD = {
  username: "dm",
  password: "a-long-enough-passphrase",
  displayName: "The DM",
  worldName: "Ethoria",
};

function postBootstrap(body: unknown): Promise<Response> {
  return fetch(`http://127.0.0.1:${PORT}/api/bootstrap`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("cold start on an empty database", () => {
  const scratch = `dm_cold_start_${process.pid}`;
  const url = TEST_DATABASE_URL.replace(/\/[^/?]+(\?.*)?$/, `/${scratch}$1`);
  let server: ChildProcess | undefined;
  let log = "";

  beforeAll(async () => {
    await testClient`CREATE DATABASE ${testClient(scratch)}`;
    server = spawn(process.execPath, [MAIN], {
      env: {
        ...process.env,
        PORT: String(PORT),
        DATABASE_URL: url,
        // Nothing reaches the store during a start.
        S3_ENDPOINT: "http://127.0.0.1:1",
        SESSION_SECRET: "dev-only-session-secret",
        COOKIE_SECURE: "false",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    for (const stream of [server.stdout, server.stderr]) {
      stream?.on("data", (chunk: Buffer) => {
        log += chunk.toString();
      });
    }
    // The server answers once it migrated and listens.
    const deadline = Date.now() + 30_000;
    while (!(await isUp())) {
      if (server.exitCode !== null) throw new Error(`The application exited:\n${log}`);
      if (Date.now() > deadline) throw new Error(`The application never answered:\n${log}`);
      await delay(250);
    }
  }, 60_000);

  afterAll(async () => {
    server?.kill();
    await testClient`DROP DATABASE IF EXISTS ${testClient(scratch)} WITH (FORCE)`;
  });

  async function isUp(): Promise<boolean> {
    try {
      return (
        await fetch(`http://127.0.0.1:${PORT}/api/bootstrap`, {
          signal: AbortSignal.timeout(2_000),
        })
      ).ok;
    } catch {
      return false;
    }
  }

  it("migrated the database before serving", async () => {
    const client = postgres(url, { max: 1 });
    const migrated = await client`select count(*)::int as count from drizzle.__drizzle_migrations`;
    const tables = await client`select count(*)::int as count from information_schema.tables where table_schema = 'public'`;
    await client.end();
    expect(migrated[0]?.count).toBeGreaterThan(0);
    expect(tables[0]?.count).toBeGreaterThan(10);
    expect(log).toMatch(/Database migrations are up to date/);
  });

  it("serves the offline shell's entry files from the built frontend", async () => {
    // The built application serves the frontend build as it is: the
    // service worker script and the web manifest come out of that build
    // and must reach the browser with the types it expects.
    const worker = await fetch(`http://127.0.0.1:${PORT}/sw.js`);
    expect(worker.status).toBe(200);
    expect(worker.headers.get("content-type")).toMatch(/javascript/);
    expect(worker.headers.get("cache-control")).toBe("no-cache");
    const manifest = await fetch(`http://127.0.0.1:${PORT}/manifest.webmanifest`);
    expect(manifest.status).toBe(200);
    expect(manifest.headers.get("content-type")).toMatch(/json/);
    expect(await manifest.json()).toMatchObject({ name: "DM Assistant", display: "standalone" });
  });

  it("says that no account exists", async () => {
    const response = await fetch(`http://127.0.0.1:${PORT}/api/bootstrap`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ adminExists: false });
  });

  it("refuses an input the wizard does not accept as an invalid request", async () => {
    const response = await postBootstrap({ ...WIZARD, username: "Admin", password: "short" });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      code: "fields_invalid",
      issues: expect.arrayContaining([
        expect.objectContaining({ path: "username" }),
        expect.objectContaining({ path: "password" }),
      ]),
    });
  });

  it("creates the administrator the setup flow asks for", async () => {
    const response = await postBootstrap(WIZARD);
    expect(response.status).toBe(201);
    const state = await (await fetch(`http://127.0.0.1:${PORT}/api/bootstrap`)).json();
    expect(state).toMatchObject({ adminExists: true, worldName: "Ethoria" });
  });

  it("refuses a second setup once an account exists", async () => {
    // The route is limited to three creations a minute: this is the
    // third request of the run.
    const response = await postBootstrap({ ...WIZARD, username: "other" });
    expect(response.status).toBe(409);
  });
});
