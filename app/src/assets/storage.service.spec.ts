import {
  CopyObjectCommand,
  HeadBucketCommand,
  ListObjectsV2Command,
  S3Client,
} from "@aws-sdk/client-s3";
import { describe, expect, it, vi } from "vitest";
import { StorageService } from "./storage.service.js";

type Page = { Contents?: { Key?: string }[]; IsTruncated?: boolean; NextContinuationToken?: string };

describe("StorageService.listKeys", () => {
  it("follows the continuation token until the store says the listing is complete", async () => {
    const pages: Page[] = [
      {
        Contents: [{ Key: "a" }, { Key: undefined }, {}],
        IsTruncated: true,
        NextContinuationToken: "page-2",
      },
      { Contents: [{ Key: "b" }], IsTruncated: true, NextContinuationToken: "page-3" },
      { Contents: [{ Key: "c" }], IsTruncated: false },
      { Contents: [{ Key: "never-read" }] },
    ];
    const send = vi.fn(async (_command: ListObjectsV2Command) => pages.shift());
    const storage = new StorageService({ send } as unknown as S3Client);

    const keys = await storage.listKeys("bucket");

    expect(keys).toEqual(["a", "b", "c"]);
    expect(send).toHaveBeenCalledTimes(3);
    const tokens = send.mock.calls.map(([command]) => [
      command.input.Bucket,
      command.input.ContinuationToken,
    ]);
    // The first call carries no token; each next one echoes what the
    // store returned — a dropped token would loop, a wrong one would skip.
    expect(tokens).toEqual([["bucket", undefined], ["bucket", "page-2"], ["bucket", "page-3"]]);
  });

  it("answers an empty bucket with one call and no keys", async () => {
    const send = vi.fn(async () => ({ IsTruncated: false }));
    const storage = new StorageService({ send } as unknown as S3Client);

    expect(await storage.listKeys("bucket")).toEqual([]);
    expect(send).toHaveBeenCalledOnce();
  });
});

type ObjectPage = {
  Contents?: { Key?: string; LastModified?: Date }[];
  IsTruncated?: boolean;
  NextContinuationToken?: string;
};

describe("StorageService.listObjects", () => {
  it("lists a prefix with each object's date, the cursor followed", async () => {
    const early = new Date("2026-12-01T03:00:00.000Z");
    const late = new Date("2026-12-20T03:00:00.000Z");
    const pages: ObjectPage[] = [
      {
        Contents: [{ Key: "trash/a", LastModified: early }, { Key: "trash/b" }],
        IsTruncated: true,
        NextContinuationToken: "page-2",
      },
      { Contents: [{ Key: "trash/c", LastModified: late }], IsTruncated: false },
    ];
    const send = vi.fn(async (_command: ListObjectsV2Command) => pages.shift());
    const storage = new StorageService({ send } as unknown as S3Client);

    expect(await storage.listObjects("bucket", "trash/")).toEqual([
      { key: "trash/a", lastModified: early },
      // A store that dates none: null, never invented.
      { key: "trash/b", lastModified: null },
      { key: "trash/c", lastModified: late },
    ]);
    expect(send.mock.calls.map(([command]) => command.input.Prefix)).toEqual([
      "trash/",
      "trash/",
    ]);
  });

  it("asks for the whole bucket when no prefix is given", async () => {
    const send = vi.fn(async () => ({ Contents: [{ Key: "a", LastModified: new Date(0) }] }));
    const storage = new StorageService({ send } as unknown as S3Client);

    await storage.listObjects("bucket");
    expect(send.mock.calls[0]![0].input).toMatchObject({ Bucket: "bucket" });
    expect(send.mock.calls[0]![0].input.Prefix).toBeUndefined();
  });
});

describe("StorageService.copy", () => {
  it("addresses the source as a path, each of its segments encoded", async () => {
    const send = vi.fn(async () => ({}));
    const storage = new StorageService({ send } as unknown as S3Client);

    await storage.copy(
      { bucket: "dm-assistant", key: "assets/1/original map.png" },
      { bucket: "dm-assistant-backups", key: "dm-assistant/assets/1/original map.png" },
    );

    expect(send).toHaveBeenCalledOnce();
    const input = (send.mock.calls[0]![0] as CopyObjectCommand).input;
    expect(input.Bucket).toBe("dm-assistant-backups");
    expect(input.Key).toBe("dm-assistant/assets/1/original map.png");
    // The key's own slashes stay separators; a space, and anything a
    // URL would read otherwise, is encoded.
    expect(input.CopySource).toBe("/dm-assistant/assets/1/original%20map.png");
  });
});

describe("StorageService.ensureBucket", () => {
  it("checks each bucket once, the asset and the backup bucket alike", async () => {
    const send = vi.fn(async (command: HeadBucketCommand) => ({ Bucket: command.input.Bucket }));
    const storage = new StorageService({ send } as unknown as S3Client);

    await storage.ensureBucket("assets");
    await storage.ensureBucket("backups");
    await storage.ensureBucket("assets");
    await storage.ensureBucket("backups");

    expect(send).toHaveBeenCalledTimes(2);
  });
});
