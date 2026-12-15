import { ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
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
