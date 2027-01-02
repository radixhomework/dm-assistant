import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { once } from "node:events";
import { pack, type Pack } from "tar-stream";
import { TRASH_PREFIX, untrash } from "../assets/trash.js";
import type { StoredObject } from "../assets/storage.service.js";
import type { BackupManifest } from "./manifest.js";

/**
 * The backup archive (on-demand-backup, design decisions 1 and 2): one
 * uncompressed tar holding, in this order, the manifest, the database
 * dump, then every object of the asset bucket in the lexical order of
 * the names the archive gives them.
 */
export const MANIFEST_ENTRY = "manifest.json";
export const DUMP_ENTRY = "database.dump";

/** An object of the asset bucket as the archive holds it. */
export type ArchiveObject = { source: string; name: string };

function byName(a: ArchiveObject, b: ArchiveObject): number {
  if (a.name < b.name) return -1;
  if (a.name > b.name) return 1;
  return 0;
}

/**
 * The objects of the asset bucket as the archive holds them (design
 * decision 2). An object of the trash area is held under the key it was
 * trashed from, so a dump that still references the asset finds its
 * bytes — and no entry of an archive carries a trash name. When a key
 * exists both live and trashed, the live one is the entry: it is the
 * one the gateway serves, and the one the dump references.
 */
export function planArchive(sources: Iterable<string>): ArchiveObject[] {
  const byTheirName = new Map<string, ArchiveObject>();
  for (const source of sources) {
    const trashed = source.startsWith(TRASH_PREFIX);
    const name = trashed ? untrash(source) : source;
    const known = byTheirName.get(name);
    if (known === undefined || (known.source.startsWith(TRASH_PREFIX) && !trashed)) {
      byTheirName.set(name, { source, name });
    }
  }
  return [...byTheirName.values()].sort(byName);
}

export type SpooledDump = { path: string; bytes: number };

/**
 * Writes the dump to a temporary file of the container. A tar header
 * names its entry's size before the entry's bytes, and a dump's size is
 * known only once it is whole: the dump alone is spooled, to learn it.
 * The images — the bulk of a backup — are never spooled. The caller
 * removes the file (`release`).
 */
export async function spoolDump(dump: Readable, directory: string): Promise<SpooledDump> {
  const path = join(directory, DUMP_ENTRY);
  await pipeline(dump, createWriteStream(path));
  const { size } = await stat(path);
  return { path, bytes: size };
}

/** A temporary directory for one run, and what removes it. */
export async function scratchDirectory(): Promise<{ directory: string; release: () => Promise<void> }> {
  const directory = await mkdtemp(join(tmpdir(), "dm-backup-"));
  return { directory, release: () => rm(directory, { recursive: true, force: true }) };
}

export type ArchiveParts = {
  manifest: BackupManifest;
  dump: SpooledDump;
  objects: ArchiveObject[];
  /** Opens an object of the asset bucket for reading. */
  open: (source: string) => Promise<StoredObject>;
};

type Entry = { name: string; size: number; mtime: Date; open: () => Promise<Readable> };

/**
 * The archive as a byte stream. Nothing is built before the first read;
 * a reader that stops ends the building — the open object is closed,
 * nothing is requested from the store again.
 */
export function archiveStream(parts: ArchiveParts): Readable {
  return new TarStream((tar) => fill(tar, parts));
}

class TarStream extends Readable {
  private readonly tar: Pack = pack();
  private started = false;

  constructor(private readonly fill: (tar: Pack) => Promise<void>) {
    super();
  }

  /** A pull. The first one starts the archive; a later one resumes it. */
  override _read(): void {
    if (this.started) {
      this.tar.resume();
      return;
    }
    this.started = true;
    // Copied: the writer hands out slices of a buffer it reuses, and a
    // chunk pushed by reference would change under its reader.
    this.tar.on("data", (chunk: unknown) => {
      if (!this.push(Buffer.from(toBuffer(chunk)))) this.tar.pause();
    });
    this.tar.on("end", () => this.push(null));
    this.tar.on("error", (error: Error) => this.destroy(error));
    this.fill(this.tar).then(
      () => this.tar.finalize(),
      (error: Error) => this.tar.destroy(error),
    );
  }

  /** The stream is over — read to the end, or abandoned: so is the archive. */
  override _destroy(error: Error | null, callback: (error: Error | null) => void): void {
    this.tar.destroy();
    callback(error);
  }
}

async function fill(tar: Pack, parts: ArchiveParts): Promise<void> {
  const mtime = new Date(parts.manifest.takenAt);
  const manifest = Buffer.from(`${JSON.stringify(parts.manifest, null, 2)}\n`);
  tar.entry({ name: MANIFEST_ENTRY, size: manifest.length, mtime }, manifest);
  await addEntry(tar, {
    name: DUMP_ENTRY,
    size: parts.dump.bytes,
    mtime,
    open: async () => createReadStream(parts.dump.path),
  });
  for (const object of parts.objects) {
    // Opened before its header: the header needs the size.
    const stored = await parts.open(object.source);
    if (stored.size === undefined) {
      stored.close();
      throw new Error(`The store gave no size for "${object.source}"`);
    }
    try {
      await addEntry(tar, { name: object.name, size: stored.size, mtime, open: async () => stored.body });
    } finally {
      stored.close();
    }
  }
}

/** Writes one entry: the header, then the body under backpressure. */
async function addEntry(tar: Pack, entry: Entry): Promise<void> {
  const sink = tar.entry({ name: entry.name, size: entry.size, mtime: entry.mtime });
  const body = await entry.open();
  try {
    for await (const chunk of body) {
      if (sink.write(toBuffer(chunk))) continue;
      await drained(sink);
    }
    await new Promise<void>((resolve, reject) => {
      sink.end((error: Error | null | undefined) => {
        if (error) reject(error);
        else resolve();
      });
    });
  } finally {
    body.destroy();
  }
}

function toBuffer(chunk: unknown): Buffer {
  return Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
}

/** The sink's drain — or its end, should the archive be abandoned meanwhile. */
function drained(sink: ReturnType<Pack["entry"]>): Promise<void> {
  const closed = once(sink, "close").then(() => {
    throw new Error("The archive was closed before it was whole");
  });
  const drained = once(sink, "drain").then(() => undefined);
  return Promise.race([drained, closed]);
}
