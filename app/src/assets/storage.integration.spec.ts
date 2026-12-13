import { Readable } from "node:stream";
import { S3Client } from "@aws-sdk/client-s3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createS3Client, StorageService } from "./storage.service.js";
import { emptyBucket, png, s3TestConfig, streamOf, testBucket } from "../testing/test-s3.js";

const storageSuite = s3TestConfig ? describe : describe.skip;

/** Byte-for-byte equality and a live-socket check against a real store. */
storageSuite("StorageService (integration)", () => {
  let client: S3Client;
  let storage: StorageService;
  let bucket: string;

  beforeAll(async () => {
    bucket = testBucket("storage");
    client = createS3Client(s3TestConfig!);
    storage = new StorageService(client);
  });

  afterAll(async () => {
    if (bucket) await emptyBucket(client, bucket);
    client.destroy();
  });

  it("creates a missing bucket on first use and does not recreate it", async () => {
    await storage.ensureBucket(bucket);
    // The second call resolves from the remembered state: no request.
    let calls = 0;
    const send = client.send.bind(client);
    client.send = ((...args: Parameters<typeof send>) => {
      calls += 1;
      return send(...args);
    }) as typeof client.send;
    await storage.ensureBucket(bucket);
    client.send = send;
    expect(calls).toBe(0);
    // And the bucket is really there: a put succeeds.
    await storage.put(bucket, "probe", { stream: Readable.from([Buffer.from("x")]), contentLength: 1 });
  });

  it("streams a 12 MB body without holding it in memory", async () => {
    const bytes = 12 * 1024 * 1024;
    const before = process.memoryUsage().rss;
    // One chunk pushed over and over: the source allocates nothing per
    // block, so any growth of the order of the file is the SDK buffering.
    let sent = 0;
    const block = Buffer.alloc(256 * 1024, 7);
    const source = new Readable({
      read() {
        if (sent >= bytes) {
          this.push(null);
          return;
        }
        sent += block.length;
        this.push(block);
      },
    });
    await storage.put(bucket, "big", { stream: source, contentLength: bytes });
    const growth = process.memoryUsage().rss - before;
    expect(growth).toBeLessThan(bytes / 2);

    const stored = await storage.get(bucket, "big");
    let received = 0;
    for await (const chunk of stored.body) received += (chunk as Buffer).length;
    expect(received).toBe(bytes);
    expect(stored.etag).toMatch(/^"[0-9a-f]{32}"$/);
    expect(stored.size).toBe(bytes);
  });

  it("round-trips an object, reports a deleted one as missing, deletes blind", async () => {
    const image = await png(8, 8);
    await storage.put(bucket, "a", { stream: streamOf(image), contentLength: image.length });
    const stored = await storage.get(bucket, "a");
    const chunks: Buffer[] = [];
    for await (const chunk of stored.body) chunks.push(chunk as Buffer);
    expect(Buffer.concat(chunks).equals(image)).toBe(true);

    await storage.delete(bucket, "a");
    await expect(storage.get(bucket, "a")).rejects.toMatchObject({ name: "AssetNotFoundError" });
    // Deleting a missing key is a no-op.
    await storage.delete(bucket, "a");
  });

  it("lists every stored key, across pagination boundaries", async () => {
    await storage.put(bucket, "list/original", { stream: streamOf(await png(4, 4)) });
    await storage.put(bucket, "list/thumbnail", { stream: streamOf(await png(4, 4)) });
    await storage.put(bucket, "list/other", { stream: streamOf(await png(4, 4)) });
    const keys = await storage.listKeys(bucket);
    // The listing is complete: each key exactly once (the cursor never
    // duplicates across pages).
    expect(keys.filter((key) => key.startsWith("list/")).sort()).toEqual([
      "list/original",
      "list/other",
      "list/thumbnail",
    ]);
    await storage.delete(bucket, "list/original");
    await storage.delete(bucket, "list/thumbnail");
    await storage.delete(bucket, "list/other");
  });
});
