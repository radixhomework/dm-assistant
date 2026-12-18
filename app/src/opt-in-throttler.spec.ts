import { request as httpRequest } from "node:http";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Reflector } from "@nestjs/core";
import { ThrottlerStorageService } from "@nestjs/throttler";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { McpController } from "./mcp/mcp.controller.js";
import { ProbeModule } from "./testing/throttle-probe.js";
import { OptInThrottlerGuard, THROTTLER_CONFIGURATION } from "./opt-in-throttler.guard.js";

function get(
  port: number,
  path: string,
  headers: Record<string, string> = {},
): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: "127.0.0.1", port, method: "GET", path, headers }, (res) => {
      res.resume();
      res.on("end", () => resolve(res.statusCode ?? 0));
    });
    req.on("error", reject);
    req.end();
  });
}

async function boot(trustProxyHops: number): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(ProbeModule, { logger: false });
  // The same expression main.ts applies.
  if (trustProxyHops > 0) {
    app.set("trust proxy", trustProxyHops);
  }
  await app.listen(0, "127.0.0.1");
  return app;
}

/**
 * The throttler is OPT-IN (opt-in-throttler.guard.ts): a route is limited
 * only when it carries `@Throttle`. The stock guard would limit every
 * route against the configured throttler — these specs pin the opt-in
 * behavior and the library's metadata keys the guard reads.
 */
describe("OptInThrottlerGuard", () => {
  let app: NestExpressApplication;
  let port: number;

  beforeAll(async () => {
    app = await boot(0);
    port = (app.getHttpServer().address() as { port: number }).port;
  });

  afterAll(async () => {
    await app?.close();
  });

  it("limits a decorated route past its limit", async () => {
    const statuses = [];
    for (let i = 0; i < 4; i++) statuses.push(await get(port, "/t/limited"));
    expect(statuses).toEqual([200, 200, 200, 429]);
  });

  it("never limits a route without the decorator", async () => {
    for (let i = 0; i < 8; i++) {
      expect(await get(port, "/t/free")).toBe(200);
    }
  });

  it("keys the limit on the client address, ignoring a forged header without trust proxy", async () => {
    // A fresh app: the budget of the address starts empty, so the check
    // holds when this test runs alone as well as after the others.
    const fresh = await boot(0);
    const freshPort = (fresh.getHttpServer().address() as { port: number }).port;
    try {
      const statuses = [];
      for (let i = 0; i < 3; i++) statuses.push(await get(freshPort, "/t/limited"));
      // A client claiming another address in X-Forwarded-For is still
      // the same one: the address is spent.
      statuses.push(await get(freshPort, "/t/limited", { "x-forwarded-for": "203.0.113.9" }));
      expect(statuses).toEqual([200, 200, 200, 429]);
    } finally {
      await fresh.close();
    }
  });

  it("counts an authenticated request against its account, an anonymous one against its address", async () => {
    // The tracker is the guard's own decision: read on the request, no
    // database involved.
    const guard = new OptInThrottlerGuard(
      THROTTLER_CONFIGURATION,
      new ThrottlerStorageService(),
      new Reflector(),
    );
    const request = (session?: { userId?: unknown }, ip = "203.0.113.7") =>
      ({ ip, session, socket: { remoteAddress: ip } }) as never;
    const trackers = await Promise.all([
      guard["getTracker"](request({ userId: "alice" })),
      guard["getTracker"](request({ userId: "bob" })),
      guard["getTracker"](request(undefined)),
      guard["getTracker"](request({ userId: 42 })),
    ]);
    expect(trackers).toEqual(["account:alice", "account:bob", "203.0.113.7", "203.0.113.7"]);
  });
});

describe("OptInThrottlerGuard behind a trusted proxy hop", () => {
  let app: NestExpressApplication;
  let port: number;

  beforeAll(async () => {
    app = await boot(1);
    port = (app.getHttpServer().address() as { port: number }).port;
  });

  afterAll(async () => {
    await app?.close();
  });

  it("counts each forwarded client address separately", async () => {
    const first = [];
    for (let i = 0; i < 4; i++) {
      first.push(await get(port, "/t/limited", { "x-forwarded-for": "198.51.100.1" }));
    }
    expect(first).toEqual([200, 200, 200, 429]);

    // A different client behind the same proxy has its own budget.
    const second = [];
    for (let i = 0; i < 3; i++) {
      second.push(await get(port, "/t/limited", { "x-forwarded-for": "198.51.100.2" }));
    }
    expect(second).toEqual([200, 200, 200]);
  });
});

/** `/mcp` carries `@Throttle`: the metadata the opt-in guard needs. */
describe("McpController throttling", () => {
  it("declares the /mcp limit on the handler", () => {
    const metadata = Reflect.getMetadata(
      "THROTTLER:LIMITdefault",
      McpController.prototype.handle,
    );
    expect(metadata).toBe(120);
  });
});
