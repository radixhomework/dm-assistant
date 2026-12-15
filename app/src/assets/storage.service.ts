import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  CreateBucketCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { Agent as HttpAgent } from "node:http";
import { Agent as HttpsAgent } from "node:https";
import { NodeHttpHandler } from "@smithy/node-http-handler";
import { Readable } from "node:stream";
import { Inject, Injectable, Logger } from "@nestjs/common";
import type { Env } from "@dm/schemas";
import { AssetNotFoundError } from "./asset-errors.js";

export const S3 = "APP_S3_CLIENT";

type SdkError = { name?: string; Code?: string; $metadata?: { httpStatusCode?: number } };

function code(error: unknown): string | undefined {
  const e = error as SdkError | undefined;
  return e?.Code ?? e?.name;
}

function isNotFound(error: unknown): boolean {
  return (
    code(error) === "NotFound" ||
    code(error) === "NoSuchKey" ||
    code(error) === "NoSuchBucket" ||
    (error as SdkError | undefined)?.$metadata?.httpStatusCode === 404
  );
}

/**
 * Client for the internal object store (ARCHITECTURE §6): path-style
 * addressing so one configuration serves MinIO in development and any
 * S3 in production, keep-alive sockets through a shared agent, and
 * checksums only where the operation needs them (older S3-compatible
 * servers reject the newer default headers).
 */
export type S3Env = Pick<
  Env,
  "S3_ENDPOINT" | "S3_REGION" | "S3_ACCESS_KEY" | "S3_SECRET_KEY"
>;

export function createS3Client(env: S3Env): S3Client {
  const shared = { keepAlive: true, maxSockets: 32 } as const;
  return new S3Client({
    endpoint: env.S3_ENDPOINT,
    region: env.S3_REGION,
    forcePathStyle: true,
    credentials: {
      accessKeyId: env.S3_ACCESS_KEY,
      secretAccessKey: env.S3_SECRET_KEY,
    },
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    requestHandler: new NodeHttpHandler({
      httpAgent: new HttpAgent(shared),
      httpsAgent: new HttpsAgent(shared),
    }),
  });
}

export type PutBody = {
  /** The bytes as the SDK consumes them — a stream, never a buffer. */
  stream: Readable;
  /** Forwarded when known: a known length spares the SDK its chunked signing. */
  contentLength?: number;
};

export type StoredObject = {
  body: Readable;
  etag: string | undefined;
  size: number | undefined;
  /**
   * Releases the S3 response. Destroying the `body` wrapper is not
   * enough — `Readable.from` does not propagate destruction to an
   * unread source, and a leaked S3 response holds its pooled socket.
   */
  close: () => void;
};

/**
 * Thin wrapper over the S3 primitives the gateway needs. Bytes are
 * never assembled here: uploads hand the request stream to the SDK,
 * downloads hand the SDK stream back — the original is buffered
 * nowhere (ARCHITECTURE §6, zero in-memory buffering).
 */
@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  private bucketReady: string | null = null;

  constructor(@Inject(S3) private readonly client: S3Client) {}

  /**
   * The bucket exists after this resolves. Created on first use — a
   * fresh store needs it, and an unreachable store must never block
   * startup. A failed attempt is forgotten so the next call retries.
   */
  async ensureBucket(bucket: string): Promise<void> {
    if (this.bucketReady === bucket) return;
    await this.createBucketIfNeeded(bucket);
    this.bucketReady = bucket;
  }

  private async createBucketIfNeeded(bucket: string): Promise<void> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: bucket }));
      return;
    } catch (error) {
      // Anything but "missing" deserves a trace; the create below then
      // succeeds (another worker won the race) or fails with the cause.
      if (!isNotFound(error)) {
        this.logger.warn(`Bucket check failed for "${bucket}": ${String(error)}`);
      }
    }
    try {
      await this.client.send(new CreateBucketCommand({ Bucket: bucket }));
    } catch (error) {
      // Lost the race with another instance/worker: fine if it exists now.
      if (code(error) !== "BucketAlreadyOwnedByYou" && code(error) !== "BucketAlreadyExists") {
        throw error;
      }
    }
  }

  /** Simple PUT: the body streams straight through, multipart stays parked. */
  async put(bucket: string, key: string, body: PutBody): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: body.stream,
        ContentLength: body.contentLength,
      }),
    );
  }

  async get(bucket: string, key: string): Promise<StoredObject> {
    let result;
    try {
      result = await this.client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    } catch (error) {
      if (isNotFound(error)) throw new AssetNotFoundError(key);
      throw error;
    }
    if (result.Body === undefined) {
      throw new Error(`Empty body for "${key}"`);
    }
    // A plain Node stream for the response side — nothing is read
    // until the consumer pulls.
    const raw = result.Body as AsyncIterable<Uint8Array> & { destroy(): void };
    return {
      body: Readable.from(raw),
      etag: result.ETag,
      size: result.ContentLength,
      close: () => raw.destroy(),
    };
  }

  async head(bucket: string, key: string): Promise<{ size: number; etag: string | undefined }> {
    const result = await this.client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return { size: result.ContentLength ?? 0, etag: result.ETag };
  }

  /**
   * Whether a key is stored. False only on the store's own "not found":
   * an unreachable or failing store throws, so a caller confirming a
   * finding never mistakes an outage for an absence.
   */
  async exists(bucket: string, key: string): Promise<boolean> {
    try {
      await this.client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
      return true;
    } catch (error) {
      if (isNotFound(error)) return false;
      throw error;
    }
  }

  /** Removing a missing key is a no-op — cleanup paths call it blind. */
  async delete(bucket: string, key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
  }

  /**
   * Every stored key, paginated (ListObjectsV2, continuation-token
   * cursor — never an unbounded single call). Read side of the
   * asset-anomaly audit: the object→row direction needs the listing,
   * the per-row `head()` cannot provide it.
   */
  async listKeys(bucket: string): Promise<string[]> {
    const keys: string[] = [];
    let token: string | undefined;
    do {
      const page = await this.client.send(
        new ListObjectsV2Command({ Bucket: bucket, ContinuationToken: token }),
      );
      for (const object of page.Contents ?? []) {
        if (object.Key !== undefined) keys.push(object.Key);
      }
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token !== undefined);
    return keys;
  }
}
