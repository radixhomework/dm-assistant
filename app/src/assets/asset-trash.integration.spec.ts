import { S3Client, ListObjectsV2Command } from "@aws-sdk/client-s3";
import { NestFactory } from "@nestjs/core";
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
import { emptyBucket, png, s3TestConfig, testBucket } from "../testing/test-s3.js";
import { codeOf, send } from "../testing/gateway.js";
import { sign } from "cookie-signature";

/**
 * The asset gateway on an instance where backups are configured
 * (backups-and-restore, task 3.1): a deleted asset's objects go to the
 * trash area of the asset bucket, and the gateway no longer serves them.
 * The instance without a bucket is assets.integration.spec.ts — there, a
 * deletion destroys the objects at once.
 */
const gatewaySuite = s3TestConfig ? describe : describe.skip;

gatewaySuite("Asset gateway with backups configured (integration)", () => {
  let app: NestExpressApplication;
  let port: number;
  let cookie: string;
  let client: S3Client;
  let bucket: string;

  async function keysUnder(prefix: string): Promise<string[]> {
    const page = await client.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix }));
    return (page.Contents ?? []).map((object) => object.Key ?? "");
  }

  beforeAll(async () => {
    await testDb.execute(sql`TRUNCATE asset_references, assets, folders, entities, sessions, users CASCADE`);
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
    bucket = testBucket("gateway-trash");
    const env: Env = envSchema.parse({
      DATABASE_URL: TEST_DATABASE_URL,
      ...s3TestConfig,
      S3_BUCKET: bucket,
      // Backups configured: a deletion no longer destroys at once.
      BACKUP_S3_BUCKET: `${bucket}-backups`,
    });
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

  it("moves a deleted asset to the trash area and no longer serves it", async () => {
    const bytes = await png(8, 8);
    const id = crypto.randomUUID();
    const put = await send(port, {
      method: "PUT",
      path: `/api/assets/${id}/map.png`,
      headers: { cookie, "content-type": "image/png", "content-length": String(bytes.length) },
      chunks: [bytes],
    });
    expect(put.status).toBe(201);
    expect(await keysUnder(`assets/${id}/`)).toHaveLength(2);

    expect((await send(port, { method: "DELETE", path: `/api/assets/${id}`, headers: { cookie } })).status).toBe(204);

    // The originals are gone from where the gateway reads; their copies
    // wait under the trash area, under their key.
    expect(await keysUnder(`assets/${id}/`)).toEqual([]);
    expect((await keysUnder(`trash/assets/${id}/`)).sort()).toEqual([
      `trash/assets/${id}/original`,
      `trash/assets/${id}/thumbnail.webp`,
    ]);
    for (const path of [`/api/assets/${id}`, `/api/assets/${id}/thumbnail`]) {
      const answer = await send(port, { method: "GET", path, headers: { cookie } });
      expect(answer.status).toBe(404);
      expect(codeOf(answer)).toBe("asset_not_found");
    }
  });

  it("refuses an upload under the identifier of an asset the trash holds", async () => {
    const first = await png(8, 8);
    const id = crypto.randomUUID();
    const put = (bytes: Buffer) =>
      send(port, {
        method: "PUT",
        path: `/api/assets/${id}/map.png`,
        headers: { cookie, "content-type": "image/png", "content-length": String(bytes.length) },
        chunks: [bytes],
      });
    expect((await put(first)).status).toBe(201);
    expect((await send(port, { method: "DELETE", path: `/api/assets/${id}`, headers: { cookie } })).status).toBe(204);

    // The identifier is the deleted asset's as long as the trash holds its
    // bytes: another asset under it would be mirrored as the first one.
    const again = await put(await png(16, 16));
    expect(again.status).toBe(409);
    expect(codeOf(again)).toBe("asset_id_taken");

    // Nothing moved: the copies wait as they were, nothing live was written.
    expect(await keysUnder(`assets/${id}/`)).toEqual([]);
    expect((await keysUnder(`trash/assets/${id}/`)).sort()).toEqual([
      `trash/assets/${id}/original`,
      `trash/assets/${id}/thumbnail.webp`,
    ]);
  });
});
