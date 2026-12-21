import type { Server } from "node:http";
import { createHmac } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import express from "express";
import session from "express-session";
import type { Store } from "express-session";
import { shellHandlers } from "./shell.js";

/**
 * The shell is served before the session is read (migrate-at-startup
 * change). The store here fails as one does on a database that is down;
 * a visitor carrying a session cookie used to get a raw 500 for the
 * page, and never the one that says the application is not answering.
 */
describe("shell before the session", () => {
  let dist: string | undefined;
  let server: Server | undefined;
  const base = `http://127.0.0.1`;
  let origin = base;

  beforeAll(async () => {
    dist = await mkdtemp(path.join(tmpdir(), "dm-shell-"));
    await writeFile(path.join(dist, "index.html"), '<!doctype html><div id="root"></div>');
    // A one-pixel PNG is enough to exercise static asset delivery.
    await writeFile(path.join(dist, "favicon-32.png"), Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==",
      "base64",
    ));
    const app = express();
    // codeql[missing-rate-limiting] Test fixture: a loopback-only server
    // that lives for the spec; the shell it serves is two files written
    // above. The application's own rate limits are Nest guards, mounted
    // after these handlers.
    for (const handler of shellHandlers(dist)) app.use(handler);
    // codeql[clear-text-transmission-of-sensitive-cookie] Test fixture:
    // the cookie is `secure` in a deployment (COOKIE_SECURE); here the
    // server listens on the loopback of the test machine, over HTTP.
    app.use(
      session({
        name: "dm.sid",
        secret: "dev-only-session-secret",
        resave: false,
        saveUninitialized: false,
        store: failingStore(),
      }),
    );
    // What sits behind the session: Nest's routes, reduced to a mark.
    app.use((_req, res) => res.status(418).send("behind the session"));
    server = await new Promise<Server>((resolve) => {
      const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
    });
    const address = server.address();
    if (address === null || typeof address === "string") throw new Error("no port");
    origin = `${base}:${address.port}`;
  });
  afterAll(async () => {
    try {
      const listening = server;
      if (listening) {
        await new Promise<void>((resolve, reject) => {
          listening.close((error) => error ? reject(error) : resolve());
        });
      }
    } finally {
      if (dist) await rm(dist, { recursive: true, force: true });
    }
  });

  it("serves the page to a visitor whose session cannot be read", async () => {
    const response = await fetch(`${origin}/lore`, {
      headers: { Cookie: `dm.sid=${signed("a-session-the-store-cannot-read")}` },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toMatch(/text\/html/);
    expect(await response.text()).toMatch(/<div id="root"><\/div>/);
  });

  it("serves a static asset without reading the session", async () => {
    const response = await fetch(`${origin}/favicon-32.png`, {
      headers: { Cookie: `dm.sid=${signed("a-session")}` },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toMatch(/image\/png/);
  });

  it("leaves /api and /mcp to what sits behind the session", async () => {
    for (const route of ["/api/bootstrap", "/mcp"]) {
      const response = await fetch(`${origin}${route}`, {
        headers: { Cookie: `dm.sid=${signed("a-session")}` },
      });
      // The failing session store answers before Nest's routes would.
      expect(response.status).toBe(500);
    }
    const anonymous = await fetch(`${origin}/api/bootstrap`);
    expect(anonymous.status).toBe(418);
  });

  it("leaves anything that is not a GET to what sits behind the session", async () => {
    const response = await fetch(`${origin}/lore`, { method: "POST" });
    expect(response.status).toBe(418);
  });
});

/** A store whose database is down: every read fails. */
function failingStore(): Store {
  const store = new session.MemoryStore() as Store;
  store.get = (_id, callback) => callback(new Error("database is down"));
  return store;
}

/** A correctly signed session cookie value: the signature is over the id. */
function signed(id: string): string {
  return `s%3A${encodeURIComponent(id)}.${createHmac("sha256", "dev-only-session-secret")
    .update(id)
    .digest("base64")
    .replace(/=+$/, "")}`;
}
