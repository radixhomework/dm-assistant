import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from "@nestjs/common";
import sharp from "sharp";
import { asc, count, desc, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import type { Env, MoveAssetInput } from "@dm/schemas";
import type { Db } from "../database/database.module.js";
import { DB } from "../database/database.module.js";
import { isForeignKeyViolation, isForeignKeyViolationOf } from "../database/foreign-key-violation.js";

/** The assets' destination-folder foreign key: the only constraint
 * whose failure means "this folder is gone". */
const FOLDER_FK = "assets_folder_id_folders_id_fk";
import { assetReferences, assets, entities, folders } from "../database/schema.js";
import { BackupLayout } from "../backups/layout.js";
import { ENV } from "../config/env.js";
import { SettingsService } from "../settings/settings.service.js";
import { parseAssetReferences } from "./asset-references.js";
import { FolderNotFoundError } from "./folder-errors.js";
import { FoldersService } from "./folders.service.js";
import {
  AssetIdInvalidError,
  AssetIdTakenError,
  AssetInUseError,
  AssetNotFoundError,
  AssetTooLargeError,
  AssetTypeUnsupportedError,
} from "./asset-errors.js";
import { ByteLimiter } from "./byte-limiter.js";
import { StorageService } from "./storage.service.js";
import { trashedKey } from "./trash.js";


/** The whitelist (ARCHITECTURE §6, DM decision of 2026-12-05): the raster
 * images sharp decodes and can thumbnail. "Map sources" stay parked
 * until a format is defined. */
const ACCEPTED_FORMATS: Readonly<Record<string, string>> = {
  png: "image/png",
  jpeg: "image/jpeg",
  webp: "image/webp",
};

/** Decompression-bomb guard: anything larger is refused, never decoded. */
const MAX_PIXELS = 100_000_000;

/** Thumbnails: longest edge at most this, never larger than the original. */
const THUMBNAIL_EDGE = 1024;
const THUMBNAIL_QUALITY = 80;

const MB = 1024 * 1024;
export const DEFAULT_PAGE_SIZE = 60;
export const MAX_PAGE_SIZE = 200;

export type AssetView = {
  id: string;
  fileName: string;
  contentType: string;
  size: number;
  width: number;
  height: number;
  uploadedAt: string;
  path: string;
  thumbnailPath: string;
  referenceCount: number;
  /** Organization folder (asset-folders capability) — metadata only:
   * the gateway path never carries it. */
  folder: { id: string; name: string } | null;
  /** The display name: the stored file name without its extension
   * (the extension stays on the stored name for downloads). */
  displayName: string;
};

/** A listing scope: everything, one folder, or the uncategorized. */
export type FolderFilter = { id: string } | "none";

export type AssetPage = {
  items: AssetView[];
  page: number;
  pageSize: number;
  total: number;
};

export type UploadInput = {
  id: string;
  fileName: string;
  /** The raw request body — streamed to the store, never buffered. */
  body: Readable;
  contentLength?: number;
  userId: string;
  /** Optional destination folder — validated before any byte moves. */
  folderId?: string;
};

export type OpenedAsset = {
  fileName: string;
  contentType: string;
  body: Readable;
  etag: string | undefined;
  /** Releases the S3 response (see StoredObject.close). */
  close: () => void;
};

/** The transaction handle a drizzle transaction callback receives. */
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

type AssetRow = {
  id: string;
  s3Key: string;
  thumbnailKey: string;
  fileName: string;
  contentType: string;
  size: number;
  width: number;
  height: number;
  uploadedAt: Date | string;
  folderId: string | null;
  folderName: string | null;
};

type ViewRow = Omit<AssetRow, "s3Key" | "thumbnailKey">;

const originalKey = (id: string): string => `assets/${id}/original`;
const thumbnailKey = (id: string): string => `assets/${id}/thumbnail.webp`;

/** One untracked pair a sweep found: the record and the asset its
 * fields name. */
type SweepPair = { entityId: string; slug: string; assetId: string };

/** Pure: the untracked (record, asset) pairs of the stored records. */
function sweepWantedPairs(
  records: Array<{ id: string; slug: string; fields: unknown }>,
  trackedKeys: Set<string>,
): SweepPair[] {
  const wanted: SweepPair[] = [];
  for (const record of records) {
    const { assetIds } = parseAssetReferences((record.fields ?? {}) as Record<string, unknown>);
    for (const assetId of assetIds) {
      if (trackedKeys.has(`${record.id}:${assetId}`)) continue;
      wanted.push({ entityId: record.id, slug: record.slug, assetId });
    }
  }
  return wanted;
}

/** The postgres driver rejects a statement above 65 534 parameters:
 * two per pair bounds the backfill batches (PR review of 2026-12-07). */
const SWEEP_INSERT_BATCH = 500;

/** Inserts the missing pairs, batched; reports only the pairs this
 * call actually inserted (RETURNING skips conflicted rows). */
async function backfillPairs(
  tx: Tx,
  pairs: SweepPair[],
): Promise<Array<{ slug: string; assetId: string }>> {
  const backfilled: Array<{ slug: string; assetId: string }> = [];
  for (let start = 0; start < pairs.length; start += SWEEP_INSERT_BATCH) {
    const batch = pairs.slice(start, start + SWEEP_INSERT_BATCH);
    const statement = tx
      .insert(assetReferences)
      .values(batch.map(({ entityId, assetId }) => ({ entityId, assetId })))
      .onConflictDoNothing()
      .returning({ entityId: assetReferences.entityId, assetId: assetReferences.assetId });
    // The batches share the sweep's one transaction connection: they
    // write in order, never concurrently (S9382's documented exception).
    const inserted = await statement; // NOSONAR
    const insertedKeys = new Set(inserted.map((row) => `${row.entityId}:${row.assetId}`));
    for (const pair of batch) {
      if (insertedKeys.has(`${pair.entityId}:${pair.assetId}`)) {
        backfilled.push({ slug: pair.slug, assetId: pair.assetId });
      }
    }
  }
  return backfilled;
}

/** Pure: partitions the wanted pairs by whether their asset exists —
 * the dangling ones keep only what the sweep reports. */
function sweepSplitByLiveAssets(
  wanted: SweepPair[],
  liveIds: Set<string>,
): { backfillable: SweepPair[]; dangling: Array<{ slug: string; assetId: string }> } {
  return {
    backfillable: wanted.filter((pair) => liveIds.has(pair.assetId)),
    dangling: wanted
      .filter((pair) => !liveIds.has(pair.assetId))
      .map(({ slug, assetId }) => ({ slug, assetId })),
  };
}

/**
 * The wanted assets that exist, held for share until the sweep's
 * transaction ends: a deletion running meanwhile waits for the backfill
 * instead of breaking its insert with a foreign-key error, and one that
 * landed first leaves its reference reported as dangling (PR review of
 * 2026-12-11).
 */
async function liveAssetIds(tx: Tx, wantedIds: string[]): Promise<Set<string>> {
  if (wantedIds.length === 0) return new Set();
  const rows = await tx
    .select({ id: assets.id })
    .from(assets)
    .where(inArray(assets.id, wantedIds))
    .for("share");
  return new Set(rows.map((row) => row.id));
}

/**
 * The record of the DM's images (assets capability): upload, verify,
 * thumbnail, serve, list, delete. The application stores files — it
 * generates no content (charter rules 1 and 5): the only derived bytes
 * are the thumbnail of an image the DM uploaded.
 */
@Injectable()
export class AssetsService {
  private readonly logger = new Logger(AssetsService.name);
  /** The deletions under way, by asset id: the chain each one waits on. */
  private readonly deletions = new Map<string, Promise<void>>();

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
    private readonly storage: StorageService,
    private readonly settings: SettingsService,
    private readonly foldersService: FoldersService,
  ) {}

  /**
   * Stream in, verify by decoding, thumbnail, then record. The row is
   * written last: an upload that fails anywhere on the way leaves no
   * asset and no object.
   */
  async upload(input: UploadInput): Promise<AssetView> {
    const { id } = input;
    // The destination folder is checked before anything else — before
    // the bucket, before any byte of the upload moves.
    if (input.folderId !== undefined) {
      await this.foldersService.assertExists(input.folderId);
    }
    await this.storage.ensureBucket(this.env.S3_BUCKET);
    const taken = await this.db.select({ id: assets.id }).from(assets).where(eq(assets.id, id)).limit(1);
    if (taken.length > 0) throw new AssetIdTakenError();
    await this.assertIdIsPreservedNowhere(id);

    const maxBytes = (await this.settings.getMaxUploadMb()) * MB;
    // A declared size above the cap is refused before any byte moves.
    if (input.contentLength !== undefined && input.contentLength > maxBytes) {
      throw new AssetTooLargeError();
    }

    const key = originalKey(id);
    // The objects this upload wrote. Losing the id race sets it false:
    // the winner owns assets/<id>/, and discarding them would destroy
    // another upload's data.
    const ours = { value: true };
    try {
      // Verify by decoding what was actually stored, never what was declared.
      const image = await this.storeOriginal(input, key, maxBytes);
      const thumbnail = thumbnailKey(id);
      await this.storage.put(this.env.S3_BUCKET, thumbnail, {
        stream: Readable.from([image.thumbnail]),
        contentLength: image.thumbnail.length,
      });
      return await this.recordUpload(input, key, thumbnail, image, ours);
    } catch (error) {
      // Nothing of a failed upload stays behind — only its own objects.
      if (ours.value) await this.discard([key, thumbnailKey(id)]);
      if (error instanceof FolderNotFoundError || this.isRefusal(error)) throw error;
      // The destination vanished between its read and the insert: the
      // folder's own foreign key stopped the row, nothing dangles.
      // (Another key failing - an account deleted mid-transfer - stays
      // a storage-unavailable fault.)
      if (input.folderId !== undefined && isForeignKeyViolationOf(error, FOLDER_FK)) {
        throw new FolderNotFoundError();
      }
      this.logger.error(`Upload of "${id}" failed: ${String(error)}`);
      throw new ServiceUnavailableException("asset_storage_unavailable");
    }
  }

  /**
   * Records a stored upload: everything the answer needs is read
   * before the row is written — nothing may fail after the insert,
   * whose cleanup discards the objects, and a committed row would be
   * left without them (PR #15 review). A destination that vanished
   * since its check refuses here; losing the id race leaves the
   * winner's objects alone.
   */
  private async recordUpload(
    input: UploadInput,
    key: string,
    thumbnailKeyOf: string,
    image: { format: string; size: number; width: number; height: number },
    ours: { value: boolean },
  ): Promise<AssetView> {
    const folderName =
      input.folderId === undefined ? null : ((await this.folderNameOf(input.folderId)) ?? null);
    if (folderName === null && input.folderId !== undefined) {
      throw new FolderNotFoundError();
    }
    const inserted = await this.db
      .insert(assets)
      .values({
        id: input.id,
        s3Key: key,
        thumbnailKey: thumbnailKeyOf,
        fileName: sanitizeFileName(input.fileName),
        contentType: ACCEPTED_FORMATS[image.format],
        size: image.size,
        width: image.width,
        height: image.height,
        folderId: input.folderId ?? null,
        uploadedBy: input.userId,
      })
      .onConflictDoNothing()
      .returning();
    if (inserted.length === 0) {
      ours.value = false;
      throw new AssetIdTakenError();
    }
    return this.toView({ ...inserted[0]!, folderName }, 0);
  }

  /**
   * The upload proper: the request body streams to the store through
   * the limiter (zero in-memory buffering), then the stored object is
   * read back once — bounded by the cap — and decoded.
   * S3 takes a stream only against a declared length (the SDK refuses
   * a body of unknown length), which browsers always send. A client
   * that sends none is spooled to a temporary file first — on disk, so
   * the memory story holds — and the file streams to the store.
   */
  private async storeOriginal(
    input: UploadInput,
    key: string,
    maxBytes: number,
  ): Promise<{ size: number; width: number; height: number; format: string; thumbnail: Buffer }> {
    if (input.contentLength !== undefined) {
      await this.streamToStore(input.body, key, input.contentLength, maxBytes);
    } else {
      const spool = await this.spool(input.body, maxBytes);
      try {
        await this.streamToStore(createReadStream(spool.path), key, spool.size, maxBytes);
      } finally {
        await rm(spool.directory, { recursive: true, force: true });
      }
    }
    const bytes = await this.readBack(key, maxBytes);

    let metadata: sharp.Metadata;
    try {
      metadata = await sharp(bytes, { limitInputPixels: MAX_PIXELS, failOn: "error" }).metadata();
    } catch {
      throw new AssetTypeUnsupportedError();
    }
    if (
      metadata.format === undefined ||
      !(metadata.format in ACCEPTED_FORMATS) ||
      metadata.width === undefined ||
      metadata.height === undefined
    ) {
      throw new AssetTypeUnsupportedError();
    }
    // Decoding happens here: a readable header over unreadable pixels
    // (a truncated file, an image above the pixel limit) fails on this
    // step. Animated inputs yield their first page.
    let thumbnail: Buffer;
    try {
      thumbnail = await sharp(bytes, { limitInputPixels: MAX_PIXELS, failOn: "error" })
        .rotate() // honor the EXIF orientation the browser applies to the original
        .resize({
          width: THUMBNAIL_EDGE,
          height: THUMBNAIL_EDGE,
          fit: "inside",
          withoutEnlargement: true,
        })
        .webp({ quality: THUMBNAIL_QUALITY })
        .toBuffer();
    } catch {
      throw new AssetTypeUnsupportedError();
    }
    return {
      size: bytes.length,
      width: metadata.width,
      height: metadata.height,
      format: metadata.format,
      thumbnail,
    };
  }

  /** The limiter sits on the transfer: crossing the cap aborts it. */
  private async streamToStore(
    body: Readable,
    key: string,
    contentLength: number,
    maxBytes: number,
  ): Promise<void> {
    const limiter = new ByteLimiter(maxBytes);
    try {
      await this.storage.put(this.env.S3_BUCKET, key, {
        stream: limiter.wrap(body),
        contentLength,
      });
    } catch (error) {
      if (limiter.exceeded) throw new AssetTooLargeError();
      throw error;
    }
  }

  /** A length-less body, landed on disk under the same cap. */
  private async spool(
    body: Readable,
    maxBytes: number,
  ): Promise<{ directory: string; path: string; size: number }> {
    const directory = await mkdtemp(join(tmpdir(), "dm-assistant-upload-"));
    const path = join(directory, "body");
    const limiter = new ByteLimiter(maxBytes);
    try {
      await pipeline(limiter.wrap(body), createWriteStream(path));
    } catch (error) {
      await rm(directory, { recursive: true, force: true });
      if (limiter.exceeded) throw new AssetTooLargeError();
      throw error;
    }
    return { directory, path, size: limiter.bytesSeen };
  }

  /**
   * The stored object as one buffer. sharp reads no stream (v0.35), so
   * the verification pass holds one file at most — never more than the
   * cap allows an upload to be.
   */
  private async readBack(key: string, maxBytes: number): Promise<Buffer> {
    const object = await this.storage.get(this.env.S3_BUCKET, key);
    if (object.size !== undefined && object.size > maxBytes) {
      object.body.destroy();
      throw new AssetTooLargeError();
    }
    const chunks: Buffer[] = [];
    let total = 0;
    try {
      for await (const chunk of object.body) {
        const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
        total += part.length;
        if (total > maxBytes) throw new AssetTooLargeError();
        chunks.push(part);
      }
    } catch (error) {
      if (this.isRefusal(error)) throw error;
      throw new AssetTypeUnsupportedError();
    }
    return Buffer.concat(chunks, total);
  }

  /** The bytes and metadata to serve; streaming starts with the response. */
  async open(id: string, variant: "original" | "thumbnail"): Promise<OpenedAsset> {
    const row = await this.rowById(id);
    const key = variant === "original" ? row.s3Key : row.thumbnailKey;
    const object = await this.storage.get(this.env.S3_BUCKET, key).catch((error: unknown) => {
      // A row without its object is a broken asset, not a missing key.
      if (error instanceof AssetNotFoundError) throw new AssetNotFoundError(id);
      throw error;
    });
    return {
      fileName: row.fileName,
      contentType: variant === "original" ? row.contentType : "image/webp",
      body: object.body,
      etag: object.etag,
      close: object.close,
    };
  }

  async list(page: number, pageSize: number, folder?: FolderFilter): Promise<AssetPage> {
    // The scope of the page: everything, one folder, or the uncategorized.
    let folderCondition: SQL | undefined;
    if (folder === "none") folderCondition = isNull(assets.folderId);
    else if (folder !== undefined) folderCondition = eq(assets.folderId, folder.id);
    const [totals] = await this.db
      .select({ total: count() })
      .from(assets)
      .where(folderCondition);
    const rows = await this.db
      .select({
        id: assets.id,
        fileName: assets.fileName,
        contentType: assets.contentType,
        size: assets.size,
        width: assets.width,
        height: assets.height,
        uploadedAt: assets.uploadedAt,
        folderId: assets.folderId,
        folderName: folders.name,
        referenceCount: count(assetReferences.entityId),
      })
      .from(assets)
      .leftJoin(assetReferences, eq(assetReferences.assetId, assets.id))
      .leftJoin(folders, eq(assets.folderId, folders.id))
      .where(folderCondition)
      .groupBy(assets.id, folders.name)
      .orderBy(desc(assets.uploadedAt), desc(assets.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize);
    return {
      items: rows.map((row) => this.toView(row, Number(row.referenceCount))),
      page,
      pageSize,
      total: Number(totals!.total),
    };
  }

  /**
   * The mutable metadata of an asset — its folder and/or its display
   * name — written in one statement: a request changing both lands
   * whole or not at all. The gateway path and the objects are never
   * touched, so every record reference keeps resolving.
   */
  async updateMetadata(id: string, changes: MoveAssetInput): Promise<AssetView> {
    const { folderId, fileName } = changes;
    // The asset's existence and the display name are settled before
    // the row is written.
    const row = await this.rowById(id);
    const patch: { folderId?: string | null; fileName?: string } = {};
    if (folderId !== undefined) {
      // The destination must exist: refused before anything is written.
      if (folderId !== null && (await this.folderNameOf(folderId)) === undefined) {
        throw new FolderNotFoundError();
      }
      patch.folderId = folderId;
    }
    if (fileName !== undefined) patch.fileName = renamedFileName(row.fileName, fileName);
    try {
      const [updated] = await this.db
        .update(assets)
        .set(patch)
        .where(eq(assets.id, id))
        .returning();
      // Deleted between the read above and the write.
      if (!updated) throw new AssetNotFoundError(id);
      // The view resolves the folder from the written row: a move that
      // landed between the read and the write is reported as stored
      // (PR #15 review).
      const viewFolderName =
        updated.folderId === null ? null : ((await this.folderNameOf(updated.folderId)) ?? null);
      return this.toView(
        { ...updated, folderName: viewFolderName },
        await this.referenceCountOf(id),
      );
    } catch (error) {
      // The destination vanished between its read and the write: the
      // folder's own foreign key stopped the change.
      if (isForeignKeyViolationOf(error, FOLDER_FK)) throw new FolderNotFoundError();
      throw error;
    }
  }

  /**
   * The in-use guard lives here for the useful answer (the records)
   * and in the database for the guarantee (RESTRICT).
   */
  /**
   * The deletions of one asset run one at a time. Two in flight on the
   * same id shared the trash copies: the second relied on the copy the
   * first had made, and the first, failing later, rolled its copy back
   * — leaving the asset deleted without its original in the trash (PR
   * #27 review). In-process: the instance is one.
   */
  async delete(id: string): Promise<void> {
    const ahead = this.deletions.get(id) ?? Promise.resolve();
    let leave!: () => void;
    const turn = new Promise<void>((resolve) => {
      leave = resolve;
    });
    const mine = ahead.then(() => turn);
    this.deletions.set(id, mine);
    await ahead;
    try {
      await this.deleteOne(id);
    } finally {
      leave();
      // A later deletion keeps the chain; the last one takes it away.
      if (this.deletions.get(id) === mine) this.deletions.delete(id);
    }
  }

  private async deleteOne(id: string): Promise<void> {
    const row = await this.rowById(id);
    const records = await this.referencingRecords(id);
    if (records.length > 0) throw new AssetInUseError(records);
    const keys = [row.s3Key, row.thumbnailKey];
    // While a backup bucket is configured, the copies to the trash come
    // before the row goes: a copy that fails leaves the asset exactly as
    // it was — row and objects — and the deletion can be asked for again.
    // The other order committed the row's deletion first, and a failed
    // copy then answered an error for an asset already gone, whose
    // originals nothing would ever retire (PR #27 review).
    const preserved = this.env.BACKUP_S3_BUCKET !== "";
    const trashed = preserved ? await this.copyToTrash(keys) : [];
    try {
      await this.db.delete(assets).where(eq(assets.id, id));
    } catch (error) {
      // A copy the trash holds already is not ours to remove; the ones
      // just made describe a deletion that did not happen.
      await this.removeQuietly(trashed, "a trash copy of an asset that stays");
      // A reference landed between the check above and the delete, and
      // the database's RESTRICT stopped it: answer as the check would
      // have, with the records (PR review of 2026-12-11).
      if (!isForeignKeyViolation(error)) throw error;
      const racing = await this.referencingRecords(id);
      if (racing.length === 0) throw error;
      throw new AssetInUseError(racing);
    }
    if (preserved) {
      // The copies stand: the original's removal is best effort. One that
      // resists stays as an object without a row — the audit says so.
      await this.removeQuietly(keys, "the original of a trashed object");
    } else {
      await this.discard(keys);
    }
  }

  async referencingRecords(id: string): Promise<Array<{ slug: string; title: string }>> {
    return this.db
      .select({ slug: entities.slug, title: entities.title })
      .from(assetReferences)
      .innerJoin(entities, eq(entities.id, assetReferences.entityId))
      .where(eq(assetReferences.assetId, id))
      .orderBy(asc(entities.title), asc(entities.slug));
  }

  /**
   * Untracked-reference sweep (assets change, task 7.6): a one-off
   * verification over every stored record through parseAssetReferences.
   * The save-path guard and tracking make an untracked reference
   * impossible through the service — only a bypass (an export/import, a
   * manual write) can produce one — so the sweep finds zero rows to
   * create and backfills any it does find, reporting them.
   */
  async sweepUntrackedReferences(): Promise<{
    recordsScanned: number;
    rowsCreated: number;
    backfilled: Array<{ slug: string; assetId: string }>;
    /** References naming an asset that no longer exists: corruption
     * reported, never papered over (PR review of 2026-12-06). */
    dangling: Array<{ slug: string; assetId: string }>;
  }> {
    // One transaction, the records locked for update: a save running
    // alongside the sweep either lands before (already tracked) or
    // after (the sweep re-read the post-save fields) — never a stale
    // insert (PR review of 2026-12-07).
    return this.db.transaction(async (tx) => {
      const records = await tx.select().from(entities).for("update");
      const tracked = await tx
        .select({ entityId: assetReferences.entityId, assetId: assetReferences.assetId })
        .from(assetReferences);
      const trackedKeys = new Set(tracked.map((row) => `${row.entityId}:${row.assetId}`));
      const wanted = sweepWantedPairs(records, trackedKeys);
      const wantedIds = [...new Set(wanted.map((pair) => pair.assetId))];
      const { backfillable, dangling } = sweepSplitByLiveAssets(
        wanted,
        await liveAssetIds(tx, wantedIds),
      );
      const backfilled = await backfillPairs(tx, backfillable);
      if (backfilled.length > 0) {
        this.logger.warn(
          `Untracked asset references backfilled: ${backfilled
            .map(({ slug, assetId }) => `${slug} -> ${assetId}`)
            .join(", ")}`,
        );
      }
      if (dangling.length > 0) {
        this.logger.error(
          `Dangling asset references (records naming missing assets): ${dangling
            .map(({ slug, assetId }) => `${slug} -> ${assetId}`)
            .join(", ")}`,
        );
      }
      return { recordsScanned: records.length, rowsCreated: backfilled.length, backfilled, dangling };
    });
  }

  private async rowById(id: string): Promise<AssetRow> {
    const rows = await this.db
      .select({
        id: assets.id,
        s3Key: assets.s3Key,
        thumbnailKey: assets.thumbnailKey,
        fileName: assets.fileName,
        contentType: assets.contentType,
        size: assets.size,
        width: assets.width,
        height: assets.height,
        uploadedAt: assets.uploadedAt,
        folderId: assets.folderId,
        folderName: folders.name,
      })
      .from(assets)
      .leftJoin(folders, eq(assets.folderId, folders.id))
      .where(eq(assets.id, id))
      .limit(1);
    if (rows.length === 0) throw new AssetNotFoundError(id);
    return rows[0]!;
  }

  private async folderNameOf(id: string): Promise<string | undefined> {
    const [row] = await this.db
      .select({ name: folders.name })
      .from(folders)
      .where(eq(folders.id, id))
      .limit(1);
    return row?.name;
  }

  private async referenceCountOf(id: string): Promise<number> {
    const [row] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(assetReferences)
      .where(eq(assetReferences.assetId, id));
    return Number(row?.n ?? 0);
  }

  /**
   * An identifier is that of one asset, deleted or not. While backups
   * are configured, the trash area and the asset mirror keep a deleted
   * asset's objects under the very keys an upload of the same identifier
   * writes — and both keep what they hold. A second asset under the same
   * identifier would be mirrored as the first: a dump referencing the
   * new one would restore the old bytes (PR #27 review). The reuse is
   * refused here; nothing is overwritten there. A store that cannot
   * answer refuses the upload as well: an identifier is not declared
   * free on silence.
   */
  private async assertIdIsPreservedNowhere(id: string): Promise<void> {
    if (this.env.BACKUP_S3_BUCKET === "") return;
    const layout = new BackupLayout(this.env.BACKUP_S3_PREFIX);
    const keys = [originalKey(id), thumbnailKey(id)];
    let preserved: boolean;
    try {
      const [inTrash, inMirror] = await Promise.all([
        Promise.all(keys.map((key) => this.storage.exists(this.env.S3_BUCKET, trashedKey(key)))),
        Promise.all(keys.map((key) => this.storage.exists(this.env.BACKUP_S3_BUCKET, layout.mirror(key)))),
      ]);
      preserved = [...inTrash, ...inMirror].some(Boolean);
    } catch (error) {
      this.logger.error(`Could not check the identifier "${id}" against the trash and the mirror: ${String(error)}`);
      throw new ServiceUnavailableException("asset_storage_unavailable");
    }
    if (preserved) throw new AssetIdTakenError();
  }

  /**
   * What becomes of a deleted asset's objects (backups-and-restore,
   * design decision 5). While a backup bucket is configured they move to
   * the trash area — a server-side copy under `trash/<key>`, then the
   * original's deletion: the gateway no longer serves them, the bytes
   * stay until a complete backup covers their loss. Without a bucket
   * there is no backup to cover it, and they are destroyed at once.
   *
   * A copy the trash holds already is left as it is: the trash time of
   * an object is its copy's date, and a second attempt must not make an
   * old trash look new. A copy that fails stops before anything is
   * dropped — the bytes are never lost on the store's word.
   */
  private async copyToTrash(keys: string[]): Promise<string[]> {
    const bucket = this.env.S3_BUCKET;
    const created: string[] = [];
    for (const key of keys) {
      const trashed = trashedKey(key);
      try {
        // The existence check is inside the boundary: a store that cannot
        // answer it fails the deletion like a copy that fails, with the
        // same rollback of what this attempt made.
        if (await this.storage.exists(bucket, trashed)) continue;
        await this.storage.copy({ bucket, key }, { bucket, key: trashed });
      } catch (error) {
        this.logger.error(`Could not move "${key}" to the trash: ${String(error)}`);
        // The copies made so far describe a deletion that does not happen.
        await this.removeQuietly(created, "a trash copy of an asset that stays");
        throw new ServiceUnavailableException("asset_storage_unavailable");
      }
      created.push(trashed);
    }
    return created;
  }

  /** Best effort: an object that resists deletion is logged, the caller goes on. */
  private async removeQuietly(keys: string[], what: string): Promise<void> {
    const results = await Promise.allSettled(
      keys.map((key) => this.storage.delete(this.env.S3_BUCKET, key)),
    );
    for (const result of results) {
      if (result.status === "rejected") {
        this.logger.error(`Could not remove ${what}: ${String(result.reason)}`);
      }
    }
  }

  private discard(keys: string[]): Promise<void> {
    return this.removeQuietly(keys, "an object after a failed upload");
  }

  /** A refusal answers to the client as itself; anything else is a fault. */
  private isRefusal(error: unknown): boolean {
    return (
      error instanceof AssetTooLargeError ||
      error instanceof AssetTypeUnsupportedError ||
      error instanceof AssetIdTakenError
    );
  }

  private toView(row: ViewRow, referenceCount: number): AssetView {
    return {
      id: row.id,
      fileName: row.fileName,
      contentType: row.contentType,
      size: row.size,
      width: row.width,
      height: row.height,
      uploadedAt: new Date(row.uploadedAt).toISOString(),
      path: `/api/assets/${row.id}`,
      thumbnailPath: `/api/assets/${row.id}/thumbnail`,
      referenceCount,
      folder:
        row.folderId !== null && row.folderName !== null
          ? { id: row.folderId, name: row.folderName }
          : null,
      displayName: displayNameOf(row.fileName),
    };
  }
}

/** The name is display metadata only (Content-Disposition): keep its
 * last path segment, drop control characters, bound its length. */
export function sanitizeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  // By code point rather than by regex: a control-character character
  // class trips the no-control-regex lint rule for no benefit.
  const clean = Array.from(base)
    .filter((ch) => ch >= " " && ch !== "\u007f")
    .join("")
    .trim()
    .slice(0, 200);
  return clean.length > 0 ? clean : "image";
}

/** The name the library shows: the stored name without its extension.
 * A name made of the extension alone keeps its dot — an empty label
 * would break the card's accessible name (PR #15 review). */
function displayNameOf(fileName: string): string {
  const stripped = fileName.replace(/\.[^.]+$/, "");
  return stripped === "" ? fileName : stripped;
}

/**
 * The stored name after a display rename: the file's extension stays
 * (downloads name themselves after it) — a display name typed without
 * it gets it back, one typed with it is kept as typed. The library
 * shows the stored name without that extension, so the result must
 * still have a name to show: ".png" renames nothing.
 */
function renamedFileName(stored: string, displayName: string): string {
  const trimmed = displayName.trim();
  const dot = stored.lastIndexOf(".");
  const extension = dot > 0 ? stored.slice(dot) : "";
  const typed = extension !== "" && trimmed.toLowerCase().endsWith(extension.toLowerCase());
  const base = typed ? trimmed.slice(0, trimmed.length - extension.length) : trimmed;
  // A name made of the extension alone has nothing to display.
  if (base === "") throw new AssetIdInvalidError();
  return base + extension;
}
