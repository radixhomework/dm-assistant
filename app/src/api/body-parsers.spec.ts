import { request as httpRequest } from "node:http";
import { Readable } from "node:stream";
import express from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { isAssetRoute, registerBodyParsers } from "./body-parsers.js";

/**
 * The bootstrap leaves the asset routes without a body parser
 * (ARCHITECTURE §6): an upload's bytes reach the controller as the raw
 * request stream whatever content type a client declares. Every other
 * route keeps Nest's default parsers.
 */
describe("body parsers", () => {
  let server: ReturnType<express.Express["listen"]>;
  let port: number;

  beforeAll(async () => {
    const expressApp = express();
    registerBodyParsers({ use: expressApp.use.bind(expressApp) } as unknown as NestExpressApplication);
    expressApp.post("/api/echo", (req, res) => res.json({ body: req.body ?? null }));
    expressApp.post("/api/form", (req, res) => res.json({ body: req.body ?? null }));
    expressApp.put("/api/assets/:id", (req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (part: Buffer) => chunks.push(part));
      req.on("end", () => res.json({ body: req.body ?? null, received: Buffer.concat(chunks).toString() }));
    });
    server = expressApp.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", resolve));
    port = (server.address() as { port: number }).port;
  });

  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  function send(
    method: string,
    path: string,
    headers: Record<string, string>,
    body: string,
  ): Promise<{ status: number; json: unknown }> {
    return new Promise((resolve, reject) => {
      const req = httpRequest(
        { host: "127.0.0.1", port, method, path, headers },
        (res) => {
          const parts: Buffer[] = [];
          res.on("data", (part: Buffer) => parts.push(part));
          res.on("end", () =>
            resolve({ status: res.statusCode ?? 0, json: JSON.parse(Buffer.concat(parts).toString()) }),
          );
          res.on("error", reject);
        },
      );
      req.on("error", reject);
      Readable.from([body]).pipe(req);
    });
  }

  it("parses JSON on the other routes", async () => {
    const answer = await send("POST", "/api/echo", { "content-type": "application/json" }, '{"hello":"world"}');
    expect(answer.status).toBe(200);
    expect(answer.json).toEqual({ body: { hello: "world" } });
  });

  it("parses url-encoded forms on the other routes", async () => {
    const answer = await send("POST", "/api/form", { "content-type": "application/x-www-form-urlencoded" }, "a=1");
    expect(answer.status).toBe(200);
    expect(answer.json).toEqual({ body: { a: "1" } });
  });

  it("leaves an asset route's body untouched, even declared JSON", async () => {
    const answer = await send("PUT", "/api/assets/abc", { "content-type": "application/json" }, '{"not":"parsed"}');
    expect(answer.status).toBe(200);
    expect(answer.json).toEqual({ body: null, received: '{"not":"parsed"}' });
  });

  it("recognizes exactly the asset upload routes (PUT only)", () => {
    // Only the PUT upload is a raw-stream route; the folder move
    // (PATCH) is a normal JSON route.
    expect(isAssetRoute("/api/assets", "PUT")).toBe(true);
    expect(isAssetRoute("/api/assets/x/thumbnail", "PUT")).toBe(true);
    expect(isAssetRoute("/api/assets/x", "PATCH")).toBe(false);
    expect(isAssetRoute("/api/assetsy", "PUT")).toBe(false);
    expect(isAssetRoute("/api/records", "PUT")).toBe(false);
  });
});
