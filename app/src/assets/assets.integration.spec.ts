import { request as httpRequest, type IncomingHttpHeaders } from "node:http";
import { putChunked } from "../testing/chunked-request.js";
import { S3Client, ListObjectsV2Command } from "@aws-sdk/client-s3";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import sharp from "sharp";
import session from "express-session";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { envSchema, type Env } from "@dm/schemas";
import { AppModule } from "../app.module.js";
import { registerBodyParsers } from "../api/body-parsers.js";
import { SessionStore } from "../auth/session.store.js";
import { assets, folders, sessions } from "../database/schema.js";
import { AssetsService } from "./assets.service.js";
import { TEST_DATABASE_URL, testDb } from "../testing/test-db.js";
import { sign } from "cookie-signature";
import { emptyBucket, noisePng, png, s3TestConfig, testBucket } from "../testing/test-s3.js";

const gatewaySuite = s3TestConfig ? describe : describe.skip;

type Answer = { status: number; headers: IncomingHttpHeaders; body: Buffer };

/** A raw HTTP request: full control over Content-Length vs chunked. */
function send(
  port: number,
  options: {
    method: string;
    path: string;
    headers?: Record<string, string>;
    chunks?: Buffer[];
  },
): Promise<Answer> {
  return new Promise((resolve, reject) => {
    let settled = false;
    // codeql[clear-text-transmission-of-sensitive-cookie] Test fixture:
    // the cookie is a signed row of the throwaway test database, sent
    // over localhost HTTP to this spec's own in-process server.
    const req = httpRequest(
      { host: "127.0.0.1", port, method: options.method, path: options.path, headers: options.headers },
      (res) => {
        const parts: Buffer[] = [];
        res.on("data", (part: Buffer) => parts.push(part));
        res.on("end", () => {
          settled = true;
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(parts) });
        });
        res.on("error", reject);
      },
    );
    // A server that cuts the transfer short (413) resets the socket
    // while the client may still be writing: the answer is the point,
    // not the write failure that follows it.
    req.on("error", (error) => {
      if (!settled) reject(error);
    });
    for (const chunk of options.chunks ?? []) req.write(chunk);
    req.end();
  });
}

function codeOf(answer: Answer): unknown {
  try {
    return JSON.parse(answer.body.toString("utf8")).code;
  } catch {
    return undefined;
  }
}

gatewaySuite("Asset gateway (integration)", () => {
  let app: NestExpressApplication;
  let port: number;
  let cookie: string;
  let client: S3Client;
  let bucket: string;
  const KB = 1024;
  const MB = 1024 * KB;

  /** A PUT with the declared length — what a browser sends. */
  const put = (
    id: string,
    bytes: Buffer,
    headers: Record<string, string> = {},
    name = "image.png",
  ) => {
    const base = { cookie, "content-type": "image/png", ...headers };
    return send(port, {
      method: "PUT",
      path: `/api/assets/${id}/${name}`,
      headers: { ...base, "content-length": String(bytes.length) },
      chunks: [bytes],
    });
  };

  const get = (path: string, headers: Record<string, string> = {}) =>
    send(port, { method: "GET", path, headers: { cookie, ...headers } });

  const del = (path: string) => send(port, { method: "DELETE", path, headers: { cookie } });

  async function storedObjects(id: string): Promise<string[]> {
    const page = await client.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: `assets/${id}/` }));
    return (page.Contents ?? []).map((object) => object.Key ?? "");
  }

  async function setMaxUploadMb(value: number | null): Promise<void> {
    if (value === null) {
      await testDb.execute(sql`DELETE FROM settings WHERE key = 'max_upload_mb'`);
      return;
    }
    await testDb
      .execute(sql`INSERT INTO settings (key, value) VALUES ('max_upload_mb', ${value}) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
  }

  beforeAll(async () => {
    await testDb.execute(sql`TRUNCATE asset_references, assets, folders, entities, sessions, users CASCADE`);
    await testDb.execute(sql`DELETE FROM settings WHERE key = 'max_upload_mb'`);
    const [user] = await testDb.execute<{ id: string }>(sql`
      INSERT INTO users (email, display_name, password_hash, role, username)
      VALUES ('dm@example.com', 'DM', 'x', 'dm', 'dm') RETURNING id
    `);
    const sessionId = `sess-${crypto.randomUUID()}`;
    await testDb.insert(sessions).values({
      id: sessionId,
      userId: user!.id,
      data: { userId: user!.id, cookie: { httpOnly: true, path: "/", sameSite: "strict" } },
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    });
    bucket = testBucket("gateway");
    process.env.SEC = "x";
    const env: Env = envSchema.parse({
      DATABASE_URL: TEST_DATABASE_URL,
      ...s3TestConfig,
      S3_BUCKET: bucket,
    });
    // express-session signs the cookie with the instance secret: the
    // test sends exactly what the browser would have received (the
    // `s:` marker tells the server the value is signed).
    cookie = `dm.sid=s:${sign(sessionId, env.SESSION_SECRET)}`;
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
    client = new S3Client({
      endpoint: s3TestConfig!.S3_ENDPOINT,
      region: s3TestConfig!.S3_REGION,
      forcePathStyle: true,
      credentials: {
        accessKeyId: s3TestConfig!.S3_ACCESS_KEY,
        secretAccessKey: s3TestConfig!.S3_SECRET_KEY,
      },
    });
  });

  afterAll(async () => {
    await app?.close();
    if (client && bucket) await emptyBucket(client, bucket);
    client?.destroy();
  });

  it("stores a map and describes it from its bytes", async () => {
    const bytes = await png(640, 400);
    const id = crypto.randomUUID();
    const answer = await put(id, bytes);
    expect(answer.status).toBe(201);
    const asset = JSON.parse(answer.body.toString("utf8")).asset;
    expect(asset).toMatchObject({
      id,
      fileName: "image.png",
      contentType: "image/png",
      size: bytes.length,
      width: 640,
      height: 400,
      path: `/api/assets/${id}`,
      thumbnailPath: `/api/assets/${id}/thumbnail`,
      referenceCount: 0,
    });
  });

  it("serves the type read from the bytes, not the declared one", async () => {
    const bytes = await sharp({ create: { width: 20, height: 20, channels: 3, background: "#123456" } })
      .jpeg()
      .toBuffer();
    const id = crypto.randomUUID();
    // Declared image/png by `put`, the bytes are a JPEG.
    expect((await put(id, bytes, { "content-type": "image/png" })).status).toBe(201);
    const answer = await get(`/api/assets/${id}`);
    expect(answer.headers["content-type"]).toBe("image/jpeg");
  });

  it("refuses a file that is not a decodable image and leaves nothing", async () => {
    const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>`);
    const id = crypto.randomUUID();
    const answer = await put(id, svg, {}, "map.png");
    expect(answer.status).toBe(415);
    expect(codeOf(answer)).toBe("asset_type_unsupported");
    expect(await storedObjects(id)).toEqual([]);

    // A truncated PNG: a readable header, an unreadable image.
    const whole = await noisePng(800, 600);
    const truncated = whole.subarray(0, whole.length - 2000);
    const partial = crypto.randomUUID();
    const partialAnswer = await put(partial, truncated);
    expect(partialAnswer.status).toBe(415);
    expect(await storedObjects(partial)).toEqual([]);
  });

  it("refuses an image above the pixel limit", async () => {
    // A real header announcing 15000 × 10000 (150 MP).
    const bytes = Buffer.from(await png(64, 64));
    bytes.writeUInt32BE(15000, 16);
    bytes.writeUInt32BE(10000, 20);
    const id = crypto.randomUUID();
    const answer = await put(id, bytes);
    expect(answer.status).toBe(415);
    expect(await storedObjects(id)).toEqual([]);
  });

  it("refuses a declared size above the limit before any byte moves", async () => {
    await setMaxUploadMb(1);
    const bytes = await noisePng(700, 700);
    expect(bytes.length).toBeGreaterThan(1 * MB);
    const id = crypto.randomUUID();
    const answer = await put(id, bytes);
    expect(answer.status).toBe(413);
    expect(codeOf(answer)).toBe("asset_too_large");
    expect(await storedObjects(id)).toEqual([]);
  });

  it("cuts a chunked upload short when it crosses the limit, without a restart", async () => {
    // Still at a 1 MB limit from the previous spec.
    const bytes = await noisePng(700, 700);
    expect(bytes.length).toBeGreaterThan(1 * MB);
    const id = crypto.randomUUID();
    const answer = await putChunked(port, {
      path: `/api/assets/${id}/image.png`,
      cookie,
      chunks: split(bytes, 256 * KB),
    });
    expect(answer.status).toBe(413);
    expect(codeOf(answer)).toBe("asset_too_large");
    expect(await storedObjects(id)).toEqual([]);

    // The limit read on every upload: back to the default, same bytes pass.
    await setMaxUploadMb(null);
    const again = crypto.randomUUID();
    const passed = await putChunked(port, {
      path: `/api/assets/${again}/image.png`,
      cookie,
      chunks: split(bytes, 256 * KB),
    });
    expect(passed.status).toBe(201);
    expect((await get(`/api/assets/${again}`)).body.equals(bytes)).toBe(true);
  });

  it("never rewrites an asset: a used id is refused and left untouched", async () => {
    const bytes = await png(32, 32);
    const id = crypto.randomUUID();
    expect((await put(id, bytes)).status).toBe(201);
    const before = await get(`/api/assets/${id}`);
    const answer = await put(id, await png(16, 16));
    expect(answer.status).toBe(409);
    expect(codeOf(answer)).toBe("asset_id_taken");
    const after = await get(`/api/assets/${id}`);
    expect(after.headers.etag).toBe(before.headers.etag);
  });

  it("refuses a malformed id and an unauthenticated upload", async () => {
    const bytes = await png(8, 8);
    const malformed = await send(port, {
      method: "PUT",
      path: "/api/assets/not-a-uuid/image.png",
      headers: { cookie, "content-length": String(bytes.length), "content-type": "image/png" },
      chunks: [bytes],
    });
    expect(malformed.status).toBe(400);
    expect(codeOf(malformed)).toBe("asset_id_invalid");

    const anonymous = await send(port, {
      method: "PUT",
      path: `/api/assets/${crypto.randomUUID()}/image.png`,
      headers: { "content-length": String(bytes.length), "content-type": "image/png" },
      chunks: [bytes],
    });
    expect(anonymous.status).toBe(401);
  });

  it("serves an asset with its exact type, the security headers and an entity tag", async () => {
    const bytes = await png(48, 24);
    const id = crypto.randomUUID();
    await put(id, bytes, {}, "north%20r%C3%A9alm.png");
    const answer = await get(`/api/assets/${id}`);
    expect(answer.status).toBe(200);
    expect(answer.body.equals(bytes)).toBe(true);
    expect(answer.headers["content-type"]).toBe("image/png");
    expect(answer.headers["x-content-type-options"]).toBe("nosniff");
    expect(answer.headers["cache-control"]).toBe("private, max-age=31536000, immutable");
    expect(answer.headers["content-disposition"]).toContain("inline;");
    expect(answer.headers["content-disposition"]).toContain("filename*=UTF-8''north%20r%C3%A9alm.png");
    expect(answer.headers.etag).toMatch(/^"[0-9a-f]{32}"$/);
    // Decoded, the name is the original one; the storage is never named.
    expect(answer.headers["content-disposition"]).not.toContain("minio");
  });

  it("answers a matching If-None-Match with 304 and no bytes", async () => {
    const bytes = await png(10, 10);
    const id = crypto.randomUUID();
    await put(id, bytes);
    const first = await get(`/api/assets/${id}`);
    const again = await get(`/api/assets/${id}`, { "if-none-match": first.headers.etag! });
    expect(again.status).toBe(304);
    expect(again.body.length).toBe(0);
    expect(again.headers.etag).toBe(first.headers.etag);
  });

  it("thumbnails to 1024 on the longest edge and never upscales", async () => {
    const large = crypto.randomUUID();
    await put(large, await png(4000, 2000));
    const largeMeta = await sharp((await get(`/api/assets/${large}/thumbnail`)).body).metadata();
    expect([largeMeta.width, largeMeta.height, largeMeta.format]).toEqual([1024, 512, "webp"]);

    const small = crypto.randomUUID();
    await put(small, await png(300, 300));
    const smallMeta = await sharp((await get(`/api/assets/${small}/thumbnail`)).body).metadata();
    expect([smallMeta.width, smallMeta.height]).toEqual([300, 300]);
    expect((await get(`/api/assets/${small}/thumbnail`)).headers["content-type"]).toBe("image/webp");
  });

  it("answers 404 for an unknown asset and 401 without a session", async () => {
    const unknown = await get(`/api/assets/${crypto.randomUUID()}`);
    expect(unknown.status).toBe(404);
    expect(codeOf(unknown)).toBe("asset_not_found");
    const anonymous = await send(port, { method: "GET", path: `/api/assets/${crypto.randomUUID()}` });
    expect(anonymous.status).toBe(401);
  });

  it("lists the assets newest first with their reference counts", async () => {
    const [entity] = await testDb.execute<{ id: string }>(sql`
      INSERT INTO entities (slug, type, perimeter, title, fields)
      VALUES ('north-realm', 'places', 'world', 'North Realm', '{}') RETURNING id
    `);
    const first = JSON.parse((await put(crypto.randomUUID(), await png(4, 4))).body.toString("utf8")).asset;
    const second = JSON.parse((await put(crypto.randomUUID(), await png(4, 4))).body.toString("utf8")).asset;
    await testDb.execute(sql`
      INSERT INTO asset_references (entity_id, asset_id) VALUES (${entity!.id}, ${second.id})
    `);

    const page = JSON.parse((await get("/api/assets?pageSize=2")).body.toString("utf8"));
    const listed = [page.items[0].id, page.items[1].id].sort();
    expect(listed).toEqual([first.id, second.id].sort());
    expect(page.items.find((item: { id: string }) => item.id === second.id).referenceCount).toBe(1);
    expect(page.items.find((item: { id: string }) => item.id === first.id).referenceCount).toBe(0);
    expect(page.total).toBeGreaterThan(2);

    // One per page: the second page continues the list.
    const secondPage = JSON.parse((await get("/api/assets?page=2&pageSize=1")).body.toString("utf8"));
    expect(secondPage.items).toHaveLength(1);
    expect(secondPage.items[0].id).not.toBe(page.items[0].id);
  });

  it("refuses to delete an asset in use, naming the records", async () => {
    const [entity] = await testDb.execute<{ id: string }>(sql`
      INSERT INTO entities (slug, type, perimeter, title, fields)
      VALUES ('sea-of-grass', 'places', 'world', 'Sea of Grass', '{}') RETURNING id
    `);
    const asset = JSON.parse((await put(crypto.randomUUID(), await png(4, 4))).body.toString("utf8")).asset;
    await testDb.execute(sql`
      INSERT INTO asset_references (entity_id, asset_id) VALUES (${entity!.id}, ${asset.id})
    `);
    const answer = await del(`/api/assets/${asset.id}`);
    expect(answer.status).toBe(409);
    const payload = JSON.parse(answer.body.toString("utf8"));
    expect(payload.code).toBe("asset_in_use");
    expect(payload.records).toEqual([{ slug: "sea-of-grass", title: "Sea of Grass" }]);
    expect((await get(`/api/assets/${asset.id}`)).status).toBe(200);

    // The database holds the invariant on its own, service or not.
    const rejection = await testDb
      .execute(sql`DELETE FROM assets WHERE id = ${asset.id}`)
      .catch((error: unknown) => error as { cause?: { constraint_name?: string } });
    expect(rejection?.cause?.constraint_name).toBe("asset_references_asset_id_assets_id_fk");
  });

  it("deletes an unreferenced asset with its objects, and 404s afterwards", async () => {
    const asset = JSON.parse((await put(crypto.randomUUID(), await png(4, 4))).body.toString("utf8")).asset;
    expect((await storedObjects(asset.id)).length).toBe(2);
    expect((await del(`/api/assets/${asset.id}`)).status).toBe(204);
    expect(await storedObjects(asset.id)).toEqual([]);
    expect((await get(`/api/assets/${asset.id}`)).status).toBe(404);
    expect((await get(`/api/assets/${asset.id}/thumbnail`)).status).toBe(404);
    expect((await del(`/api/assets/${asset.id}`)).status).toBe(404);
  });

  it("releases an asset once its last record is gone", async () => {
    const [entity] = await testDb.execute<{ id: string }>(sql`
      INSERT INTO entities (slug, type, perimeter, title, fields)
      VALUES ('lonely-hill', 'places', 'world', 'Lonely Hill', '{}') RETURNING id
    `);
    const asset = JSON.parse((await put(crypto.randomUUID(), await png(4, 4))).body.toString("utf8")).asset;
    await testDb.execute(sql`
      INSERT INTO asset_references (entity_id, asset_id) VALUES (${entity!.id}, ${asset.id})
    `);
    expect((await del(`/api/assets/${asset.id}`)).status).toBe(409);
    await testDb.execute(sql`DELETE FROM entities WHERE id = ${entity!.id}`);
    expect((await del(`/api/assets/${asset.id}`)).status).toBe(204);
  });

  /** An upload into a destination folder, through the gateway. */
  const putInFolder = (id: string, folderId: string, bytes: Buffer) =>
    send(port, {
      method: "PUT",
      path: `/api/assets/${id}/image.png?folder=${folderId}`,
      headers: { cookie, "content-type": "image/png", "content-length": String(bytes.length) },
      chunks: [bytes],
    });

  /** The service behind the gateway, for fault injection on its folder lookup. */
  const folderLookup = () =>
    app.get(AssetsService) as unknown as {
      folderNameOf: (id: string) => Promise<string | undefined>;
    };

  /** A JSON request with the session: the body it declares is sent. */
  const jsonRequest = (method: string, path: string, payload: unknown) => {
    const body = JSON.stringify(payload);
    return send(port, {
      method,
      path,
      headers: {
        cookie,
        "content-type": "application/json",
        "content-length": String(Buffer.byteLength(body)),
      },
      chunks: [Buffer.from(body)],
    });
  };

  const post = (path: string, payload: unknown) => jsonRequest("POST", path, payload);

  it("places an upload in its destination folder", async () => {
    const [folder] = await testDb.insert(folders).values({ name: "Uploads" }).returning();
    const id = crypto.randomUUID();
    const answer = await putInFolder(id, folder!.id, await png(8, 8));
    expect(answer.status).toBe(201);
    const asset = JSON.parse(answer.body.toString("utf8")).asset;
    expect(asset.folder).toEqual({ id: folder!.id, name: "Uploads" });
    expect((await get(`/api/assets?folder=${folder!.id}`)).status).toBe(200);
  });

  it("leaves neither row nor object when a lookup fails around the insert", async () => {
    // PR #15 review: a read failing after the insert used to discard the
    // stored objects while the row stayed — a broken asset whose id was
    // then refused as taken.
    const [folder] = await testDb.insert(folders).values({ name: "Broken lookup" }).returning();
    const lookup = vi.spyOn(folderLookup(), "folderNameOf").mockRejectedValue(new Error("lookup down"));
    const id = crypto.randomUUID();
    const answer = await putInFolder(id, folder!.id, await png(8, 8));
    lookup.mockRestore();
    expect(answer.status).toBe(503);
    expect(JSON.parse(answer.body.toString("utf8")).message).toBe("asset_storage_unavailable");
    expect(await testDb.select().from(assets).where(eq(assets.id, id))).toEqual([]);
    expect(await storedObjects(id)).toEqual([]);
    // The id is free again: the very same upload can be retried.
    const retry = await putInFolder(id, folder!.id, await png(8, 8));
    expect(retry.status).toBe(201);
  });

  it("answers folder_not_found when the destination vanishes during the upload", async () => {
    const [folder] = await testDb.insert(folders).values({ name: "Vanishing" }).returning();
    const lookup = vi.spyOn(folderLookup(), "folderNameOf").mockImplementation(async (id) => {
      const [row] = await testDb.select({ name: folders.name }).from(folders).where(eq(folders.id, id));
      // Gone right after its name was read: only the insert's foreign
      // key can still stop the asset.
      await testDb.delete(folders).where(eq(folders.id, id));
      return row?.name;
    });
    const id = crypto.randomUUID();
    const answer = await putInFolder(id, folder!.id, await png(8, 8));
    lookup.mockRestore();
    expect(answer.status).toBe(404);
    expect(codeOf(answer)).toBe("folder_not_found");
    expect(await testDb.select().from(assets).where(eq(assets.id, id))).toEqual([]);
    expect(await storedObjects(id)).toEqual([]);
  });

  it("answers folder requests the client got wrong with their stable codes", async () => {
    // Through the gateway: a blank name and a folder id that is not a
    // UUID are client errors with the documented codes, never 500s.
    const blank = await post("/api/folders", { name: "  " });
    expect(blank.status).toBe(400);
    expect(codeOf(blank)).toBe("folder_name_invalid");
    const missing = await post("/api/folders", {});
    expect(missing.status).toBe(400);
    expect(codeOf(missing)).toBe("folder_name_invalid");
    const renamed = await jsonRequest("PATCH", "/api/folders/not-a-uuid", { name: "X" });
    expect(renamed.status).toBe(404);
    expect(codeOf(renamed)).toBe("folder_not_found");
    const deleted = await del("/api/folders/not-a-uuid");
    expect(deleted.status).toBe(404);
    expect(codeOf(deleted)).toBe("folder_not_found");
    // A metadata update with nothing to update is a client error too.
    const asset = JSON.parse((await put(crypto.randomUUID(), await png(4, 4))).body.toString("utf8")).asset;
    const empty = await jsonRequest("PATCH", `/api/assets/${asset.id}`, {});
    expect(empty.status).toBe(400);
    const moved = await jsonRequest("PATCH", `/api/assets/${asset.id}`, { folderId: "not-a-uuid" });
    expect(moved.status).toBe(400);
  });
});

function split(bytes: Buffer, size: number): Buffer[] {
  const parts: Buffer[] = [];
  for (let offset = 0; offset < bytes.length; offset += size) {
    parts.push(bytes.subarray(offset, offset + size));
  }
  return parts;
}
