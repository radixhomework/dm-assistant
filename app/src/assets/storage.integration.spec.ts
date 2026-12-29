import { Readable } from "node:stream";
import {
  ListMultipartUploadsCommand,
  S3Client,
  UploadPartCommand,
} from "@aws-sdk/client-s3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createS3Client, StorageService } from "./storage.service.js";
import { emptyBucket, png, s3TestConfig, streamOf, testBucket } from "../testing/test-s3.js";

const storageSuite = s3TestConfig ? describe : describe.skip;

/** Byte-for-byte equality and a live-socket check against a real store. */
storageSuite("StorageService (integration)", () => {
  let client: S3Client;
  let storage: StorageService;
  let bucket: string;
  /** The buckets a spec creates beside the suite's own. */
  const extraBuckets: string[] = [];

  beforeAll(async () => {
    bucket = testBucket("storage");
    client = createS3Client(s3TestConfig!);
    storage = new StorageService(client);
  });

  afterAll(async () => {
    for (const created of [bucket, ...extraBuckets]) {
      if (created) await emptyBucket(client, created);
    }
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
    expect(await storage.exists(bucket, "a")).toBe(true);

    await storage.delete(bucket, "a");
    await expect(storage.get(bucket, "a")).rejects.toMatchObject({ name: "AssetNotFoundError" });
    expect(await storage.exists(bucket, "a")).toBe(false);
    // Deleting a missing key is a no-op.
    await storage.delete(bucket, "a");
  });

  it("lists every stored key against the real store", async () => {
    const image = await png(4, 4);
    for (const key of ["list/original", "list/thumbnail", "list/other"]) {
      await storage.put(bucket, key, { stream: streamOf(image), contentLength: image.length });
    }
    const keys = await storage.listKeys(bucket);
    // The listing is complete, each key once. The page cursor is
    // exercised by the unit spec (a real store pages at 1000 keys).
    expect(keys.filter((key) => key.startsWith("list/")).sort()).toEqual([
      "list/original",
      "list/other",
      "list/thumbnail",
    ]);
    await storage.delete(bucket, "list/original");
    await storage.delete(bucket, "list/thumbnail");
    await storage.delete(bucket, "list/other");
  });

  /** The backup primitives (backups-and-restore, task 1.4): the dump's
   * streamed upload, the server-side copy, the dated listing. */
  it("streams 20 MB as a multipart upload without holding the body in memory", async () => {
    const bytes = 20 * 1024 * 1024;
    const chunk = 1024 * 1024;
    // What left the source, and what the store confirmed: their
    // difference is what stands in memory.
    let produced = 0;
    let uploaded = 0;
    let mostInMemory = 0;
    const send = client.send.bind(client);
    client.send = ((...args: Parameters<typeof send>) => {
      return send(...args).then((result) => {
        const command = args[0];
        if (command instanceof UploadPartCommand) {
          uploaded += (command.input.Body as Uint8Array).byteLength;
        }
        return result;
      });
    }) as typeof client.send;
    const block = Buffer.alloc(chunk, 7);
    const source = new Readable({
      read() {
        // Asked for one more chunk: everything pulled so far, minus
        // what the store holds, fits the uploader's bound — two parts in
        // flight and the one being assembled. A source asked for the
        // rest of the body while nothing was uploaded would fail here.
        mostInMemory = Math.max(mostInMemory, produced - uploaded);
        expect(produced - uploaded).toBeLessThanOrEqual(2 * 5 * 1024 * 1024 + chunk);
        if (produced >= bytes) {
          this.push(null);
          return;
        }
        produced += block.length;
        this.push(block);
      },
    });

    await storage.putStream(bucket, "db/streamed.dump", source);
    client.send = send;

    expect(uploaded).toBe(bytes);
    // The body never stood whole in memory: at its fullest, less than
    // the body was out of the source and not yet on the store.
    expect(mostInMemory).toBeLessThan(bytes);
    const stored = await storage.head(bucket, "db/streamed.dump");
    expect(stored.size).toBe(bytes);
  });

  it("leaves neither object nor part when the stream fails", async () => {
    // Six megabytes, then the failure: past one part, the upload is
    // multipart and under way when the stream breaks.
    let pushed = 0;
    const failing = new Readable({
      read() {
        if (pushed < 6) {
          pushed += 1;
          this.push(Buffer.alloc(1024 * 1024, 1));
          return;
        }
        this.destroy(new Error("pg_dump: error: connection to server lost"));
      },
    });
    await expect(storage.putStream(bucket, "db/failed.dump", failing)).rejects.toThrow(
      /connection to server lost/,
    );
    expect(await storage.exists(bucket, "db/failed.dump")).toBe(false);
    // The multipart upload was aborted: nothing lingers to bill or to
    // mistake for a backup.
    const pending = await client.send(new ListMultipartUploadsCommand({ Bucket: bucket }));
    expect(pending.Uploads ?? []).toEqual([]);
  });

  it("copies an object server-side, to another bucket and inside its own", async () => {
    const image = await png(12, 9);
    const other = `${bucket}-copy`;
    await storage.ensureBucket(other);
    extraBuckets.push(other);
    await storage.put(bucket, "assets/one/original", { stream: streamOf(image), contentLength: image.length });

    await storage.copy(
      { bucket, key: "assets/one/original" },
      { bucket: other, key: "mirror/assets/one/original" },
    );
    await storage.copy(
      { bucket, key: "assets/one/original" },
      { bucket, key: "trash/assets/one/original" },
    );

    for (const [target, key] of [
      [other, "mirror/assets/one/original"],
      [bucket, "trash/assets/one/original"],
    ] as const) {
      const copied = await storage.get(target, key);
      const chunks: Buffer[] = [];
      for await (const part of copied.body) chunks.push(part as Buffer);
      copied.close();
      expect(Buffer.concat(chunks).equals(image)).toBe(true);
    }
  });

  it("lists a prefix with each object's date", async () => {
    const image = await png(4, 4);
    const before = new Date();
    await storage.put(bucket, "dated/first", { stream: streamOf(image), contentLength: image.length });
    await new Promise((resolve) => setTimeout(resolve, 1100));
    const middle = new Date();
    await storage.put(bucket, "dated/second", { stream: streamOf(image), contentLength: image.length });
    await storage.put(bucket, "elsewhere/key", { stream: streamOf(image), contentLength: image.length });

    const listed = await storage.listObjects(bucket, "dated/");
    expect(listed.map((object) => object.key).sort()).toEqual(["dated/first", "dated/second"]);
    for (const object of listed) {
      expect(object.lastModified).toBeInstanceOf(Date);
    }
    const first = listed.find((object) => object.key === "dated/first")!.lastModified!;
    const second = listed.find((object) => object.key === "dated/second")!.lastModified!;
    expect(first.getTime()).toBeGreaterThanOrEqual(before.getTime() - 1000);
    expect(second.getTime()).toBeGreaterThanOrEqual(middle.getTime() - 1000);
    expect(second.getTime()).toBeGreaterThan(first.getTime());
  });
});
