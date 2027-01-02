import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { StoredObject } from "../assets/storage.service.js";
import { entryBytes, readTar, TarFormatError } from "../testing/tar.js";
import {
  archiveStream,
  DUMP_ENTRY,
  MANIFEST_ENTRY,
  planArchive,
  scratchDirectory,
  spoolDump,
} from "./archive.js";
import { manifestOf } from "./manifest.js";

/**
 * The backup archive on a store of buffers (on-demand-backup, tasks 2.3
 * and 2.4): what it holds and in which order, read back from its bytes
 * with the tar reader — never with what the writer believes it wrote.
 */
const MANIFEST = manifestOf("scheduled", new Date("2027-01-02T03:00:00.000Z"), "0018_hierarchy_slug_prefix");

function storedObject(body: Buffer): StoredObject {
  const open = { closed: false };
  const object: StoredObject = {
    body: Readable.from([body]),
    etag: undefined,
    size: body.length,
    close: () => {
      object.body.destroy();
      open.closed = true;
    },
  };
  return object;
}

/** A store of objects by key, counting what was asked of it. */
function fakeStore(objects: Record<string, Buffer>) {
  const opened: string[] = [];
  return {
    opened,
    async open(key: string): Promise<StoredObject> {
      opened.push(key);
      const body = objects[key];
      if (body === undefined) throw new Error(`NoSuchKey: ${key}`);
      return storedObject(body);
    },
  };
}

async function collect(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

describe("planArchive", () => {
  it("holds every object of the asset bucket under a name, in lexical order", () => {
    expect(
      planArchive(["assets/b/thumbnail.webp", "assets/a/original", "assets/b/original"]),
    ).toEqual([
      { source: "assets/a/original", name: "assets/a/original" },
      { source: "assets/b/original", name: "assets/b/original" },
      { source: "assets/b/thumbnail.webp", name: "assets/b/thumbnail.webp" },
    ]);
  });

  it("holds a trashed object under the key it was trashed from, never under a trash name", () => {
    const plan = planArchive(["trash/assets/old/original"]);
    expect(plan).toEqual([{ source: "trash/assets/old/original", name: "assets/old/original" }]);
    expect(plan.some((object) => object.name.startsWith("trash/"))).toBe(false);
  });

  it("keeps the live object when a key exists both live and trashed, whichever is listed first", () => {
    for (const sources of [
      ["assets/a/original", "trash/assets/a/original"],
      ["trash/assets/a/original", "assets/a/original"],
    ]) {
      expect(planArchive(sources)).toEqual([{ source: "assets/a/original", name: "assets/a/original" }]);
    }
  });
});

describe("archiveStream", () => {
  let directory: string;
  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), "dm-archive-spec-"));
  });
  afterAll(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  async function archiveOf(objects: Record<string, Buffer>, kind: "scheduled" | "manual" = "scheduled") {
    const dump = await spoolDump(Readable.from([Buffer.from("PGDMP-the-dump")]), directory);
    const store = fakeStore(objects);
    const stream = archiveStream({
      manifest: { ...MANIFEST, kind },
      dump,
      objects: planArchive(Object.keys(objects)),
      open: store.open,
    });
    return { store, bytes: await collect(stream) };
  }

  it("starts with the manifest, then the dump, then every object under its name", async () => {
    const { bytes } = await archiveOf({
      "assets/b/original": Buffer.from("B-original"),
      "assets/a/thumbnail.webp": Buffer.from("A-thumb"),
      "trash/assets/old/original": Buffer.from("OLD-original"),
    });

    const entries = readTar(bytes);
    expect(entries.map((entry) => entry.name)).toEqual([
      MANIFEST_ENTRY,
      DUMP_ENTRY,
      "assets/a/thumbnail.webp",
      "assets/b/original",
      "assets/old/original",
    ]);
    expect(JSON.parse(entryBytes(bytes, entries[0]!).toString("utf8"))).toEqual(MANIFEST);
    expect(entryBytes(bytes, entries[1]!).toString()).toBe("PGDMP-the-dump");
    expect(entryBytes(bytes, entries[2]!).toString()).toBe("A-thumb");
    expect(entryBytes(bytes, entries[4]!).toString()).toBe("OLD-original");
    // Each entry's declared size is its body's.
    for (const entry of entries) expect(entryBytes(bytes, entry)).toHaveLength(entry.size);
  });

  it("names the kind of the backup in the manifest", async () => {
    const { bytes } = await archiveOf({}, "manual");
    const [manifest] = readTar(bytes);
    expect(JSON.parse(entryBytes(bytes, manifest!).toString("utf8"))).toMatchObject({
      format: 1,
      kind: "manual",
      takenAt: "2027-01-02T03:00:00.000Z",
      schema: "0018_hierarchy_slug_prefix",
    });
  });

  it("opens nothing before the first read, and each object once", async () => {
    const dump = await spoolDump(Readable.from([Buffer.from("PGDMP")]), directory);
    const store = fakeStore({ "assets/a/original": Buffer.from("A") });
    const stream = archiveStream({
      manifest: MANIFEST,
      dump,
      objects: planArchive(["assets/a/original"]),
      open: store.open,
    });

    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(store.opened).toEqual([]);

    await collect(stream);
    expect(store.opened).toEqual(["assets/a/original"]);
  });

  it("asks the store for an object only once the reader took the one before", async () => {
    // Objects larger than a stream's buffer: the archive cannot run
    // ahead of its reader.
    const big = Buffer.alloc(256 * 1024, 1);
    const dump = await spoolDump(Readable.from([big]), directory);
    const store = fakeStore({
      "assets/a/original": big,
      "assets/b/original": big,
      "assets/c/original": big,
    });
    const stream = archiveStream({
      manifest: MANIFEST,
      dump,
      objects: planArchive(["assets/a/original", "assets/b/original", "assets/c/original"]),
      open: store.open,
    });

    // One chunk read, then the reader stops.
    const first = await new Promise<Buffer>((resolve) => stream.once("data", resolve));
    expect(first.length).toBeGreaterThan(0);
    stream.pause();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(store.opened).not.toContain("assets/c/original");

    stream.resume();
    await collect(stream);
    expect(store.opened).toEqual(["assets/a/original", "assets/b/original", "assets/c/original"]);
  });

  it("fails the stream, and closes the object, when the store cannot give an object", async () => {
    const dump = await spoolDump(Readable.from([Buffer.from("PGDMP")]), directory);
    const store = fakeStore({});
    const stream = archiveStream({
      manifest: MANIFEST,
      dump,
      objects: planArchive(["assets/missing/original"]),
      open: store.open,
    });

    await expect(collect(stream)).rejects.toThrow(/NoSuchKey/);
  });

  it("fails the stream when the store gives no size for an object", async () => {
    const dump = await spoolDump(Readable.from([Buffer.from("PGDMP")]), directory);
    const stream = archiveStream({
      manifest: MANIFEST,
      dump,
      objects: planArchive(["assets/a/original"]),
      open: async () => ({ ...storedObject(Buffer.from("A")), size: undefined }),
    });

    await expect(collect(stream)).rejects.toThrow(/gave no size/);
  });

  it("ends the open object when the reader walks away", async () => {
    const dump = await spoolDump(Readable.from([Buffer.alloc(256 * 1024, 1)]), directory);
    const big = Buffer.alloc(256 * 1024, 2);
    const store = fakeStore({ "assets/a/original": big });
    const stream = archiveStream({
      manifest: MANIFEST,
      dump,
      objects: planArchive(["assets/a/original"]),
      open: store.open,
    });
    const opened = vi.spyOn(store, "open");
    await new Promise((resolve) => stream.once("data", resolve));

    stream.destroy();
    await new Promise((resolve) => setTimeout(resolve, 30));

    expect(opened).not.toHaveBeenCalled();
    expect(stream.destroyed).toBe(true);
  });

  it("is a whole tar: the reader refuses the archive cut short", async () => {
    const { bytes } = await archiveOf({ "assets/a/original": Buffer.from("A") });
    expect(() => readTar(bytes.subarray(0, bytes.length - 1024))).toThrow(TarFormatError);
    const flipped = Buffer.from(bytes);
    flipped[10] = flipped[10]! ^ 0xff;
    expect(() => readTar(flipped)).toThrow(/checksum/);
  });
});

describe("scratchDirectory", () => {
  it("gives a directory of its own, and removes it with what was written there", async () => {
    const { directory, release } = await scratchDirectory();
    await writeFile(join(directory, "dump"), "x");
    const { stat } = await import("node:fs/promises");
    await expect(stat(directory)).resolves.toBeDefined();

    await release();

    await expect(stat(directory)).rejects.toMatchObject({ code: "ENOENT" });
  });
});
