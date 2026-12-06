import { Readable } from "node:stream";
import { DeleteObjectsCommand, ListObjectsV2Command } from "@aws-sdk/client-s3";
import sharp from "sharp";

/**
 * A real S3 for the asset-gateway integration specs: the CI service
 * container, or a throwaway MinIO started by hand locally
 * (docs/assets.md). Specs skip explicitly — never silently pass — when
 * `S3_TEST_ENDPOINT` is absent.
 */
export const s3TestConfig = (() => {
  const endpoint = process.env.S3_TEST_ENDPOINT;
  if (!endpoint) return null;
  return {
    S3_ENDPOINT: endpoint,
    S3_REGION: "us-east-1",
    S3_BUCKET: process.env.S3_TEST_BUCKET ?? "dm-assistant-test",
    S3_ACCESS_KEY: process.env.S3_TEST_ACCESS_KEY ?? "minioadmin",
    S3_SECRET_KEY: process.env.S3_TEST_SECRET_KEY ?? "minioadmin",
  };
})();

/** One prefix per spec file, so files cannot see each other's objects. */
export function testBucket(name: string): string {
  if (!s3TestConfig) throw new Error("S3_TEST_ENDPOINT is not set");
  return `${s3TestConfig.S3_BUCKET}-${name}-${process.pid}`;
}

/** Page by page, in batch deletes — recursion rather than a loop, so
 * no await sits inside a loop construct (Sonar S9382). */
export async function emptyBucket(
  client: import("@aws-sdk/client-s3").S3Client,
  bucket: string,
  token?: string,
): Promise<void> {
  const page = await client.send(
    new ListObjectsV2Command({ Bucket: bucket, ContinuationToken: token }),
  );
  const objects = (page.Contents ?? []).map((object) => ({ Key: object.Key }));
  if (objects.length > 0) {
    await client.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: objects } }));
  }
  if (!page.IsTruncated) return;
  await emptyBucket(client, bucket, page.NextContinuationToken);
}

/** A PNG of the given size, solid color — the bytes a DM would upload. */
export async function png(width: number, height: number): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: "#4a6d8c" } })
    .png()
    .toBuffer();
}

/** Random pixels: incompressible, so its size tracks its resolution. */
export async function noisePng(width: number, height: number): Promise<Buffer> {
  const raw = Buffer.alloc(width * height * 3);
  // Web Crypto caps one call at 64 KB.
  for (let i = 0; i < raw.length; i += 60 * 1024) {
    crypto.getRandomValues(raw.subarray(i, i + 60 * 1024));
  }
  return sharp(raw, { raw: { width, height, channels: 3 } }).png().toBuffer();
}

export function streamOf(buffer: Buffer, chunkSize = 64 * 1024): Readable {
  return Readable.from(
    (function* () {
      for (let offset = 0; offset < buffer.length; offset += chunkSize) {
        yield buffer.subarray(offset, offset + chunkSize);
      }
    })(),
  );
}
