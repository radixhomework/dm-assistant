/**
 * A reader for the tar archives the application writes
 * (`app/src/backups/archive.ts`): the base format, header by header. The
 * specs read an archive back with it — it checks the bytes themselves,
 * not what the writing library believes it wrote.
 */
const BLOCK = 512;
const HEADER = {
  name: [0, 100],
  size: [124, 136],
  typeflag: 156,
  prefix: [345, 155],
} as const;

export type TarEntry = {
  name: string;
  size: number;
  /** Where the entry's bytes start in the archive. */
  offset: number;
};

export class TarFormatError extends Error {
  constructor(detail: string) {
    super(`Not a tar archive: ${detail}`);
    this.name = "TarFormatError";
  }
}

function octal(field: Buffer): number {
  const text = field.toString("ascii").replace(/\0.*$/u, "").trim();
  if (!/^[0-7]*$/u.test(text)) throw new TarFormatError(`a size field reads "${text}"`);
  return Number.parseInt(text || "0", 8);
}

/** Checks an entry's header checksum: the archive is read as any tar would. */
function checked(header: Buffer, index: number): void {
  const stored = octal(header.subarray(148, 156));
  let sum = 0;
  for (let i = 0; i < BLOCK; i += 1) sum += i >= 148 && i < 156 ? 32 : header[i]!;
  if (sum !== stored) throw new TarFormatError(`the checksum of entry ${index} does not match`);
}

const text = (header: Buffer, [from, to]: readonly [number, number]): string =>
  header.subarray(from, to).toString("utf8").replace(/\0.*$/u, "");

/**
 * The entries of an archive, in order. Refuses what is not a whole tar
 * in the base format: a bad checksum, a truncated entry, a missing
 * end-of-archive marker.
 */
export function readTar(archive: Buffer): TarEntry[] {
  const entries: TarEntry[] = [];
  let position = 0;
  while (position + BLOCK <= archive.length) {
    const header = archive.subarray(position, position + BLOCK);
    if (header.every((byte) => byte === 0)) {
      // The end: two zero blocks, then padding only.
      const rest = archive.subarray(position);
      const blocks = Math.ceil(rest.length / BLOCK) - 2;
      const padding = blocks > 0 ? rest.subarray(2 * BLOCK, (2 + blocks) * BLOCK) : Buffer.alloc(0);
      if (rest.length < 2 * BLOCK || padding.some((byte) => byte !== 0)) {
        throw new TarFormatError("the end-of-archive marker is missing or followed by data");
      }
      return entries;
    }
    checked(header, entries.length);
    const type = String.fromCharCode(header[HEADER.typeflag] ?? 0);
    if (type !== "0" && type !== "\0") {
      throw new TarFormatError(`entry ${entries.length} has type "${type}", the base format holds files only`);
    }
    const prefix = text(header, HEADER.prefix);
    const name = `${prefix ? `${prefix}/` : ""}${text(header, HEADER.name)}`;
    const size = octal(header.subarray(...HEADER.size));
    const offset = position + BLOCK;
    if (offset + size > archive.length) {
      throw new TarFormatError(`entry "${name}" is truncated`);
    }
    entries.push({ name, size, offset });
    position = offset + Math.ceil(size / BLOCK) * BLOCK;
  }
  throw new TarFormatError("the archive ends before its end-of-archive marker");
}

/** An entry's bytes. */
export function entryBytes(archive: Buffer, entry: TarEntry): Buffer {
  return archive.subarray(entry.offset, entry.offset + entry.size);
}
