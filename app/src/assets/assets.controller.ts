import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Logger,
  Param,
  Patch,
  Put,
  Query,
  Req,
  Res,
} from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { Response } from "express";
import { moveAssetSchema, type MoveAssetInput } from "@dm/schemas";
import { z } from "zod";
import type { AuthedRequest } from "../auth/auth.guard.js";
import { AssetIdInvalidError } from "./asset-errors.js";
import { FolderNotFoundError } from "./folder-errors.js";
import {
  AssetsService,
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  type FolderFilter,
} from "./assets.service.js";

const assetIdSchema = z.uuid();
// Absent → the default; anything present but malformed is a client error.
const pageSchema = z.coerce.number().int().min(1).max(1_000_000).optional().default(1);
const pageSizeSchema = z.coerce
  .number()
  .int()
  .min(1)
  .max(MAX_PAGE_SIZE)
  .optional()
  .default(DEFAULT_PAGE_SIZE);

/** Assets are never rewritten (the id is single-use): the browser may
 * keep them a year without asking again (ARCHITECTURE §6). */
const IMMUTABLE_CACHE = "private, max-age=31536000, immutable";

/**
 * Uploads per minute, per account — far above a hand-driven manager,
 * which sends one file at a time. Declared ahead of its enforcement:
 * the throttler guard is wired with the hardening work (ROADMAP P6),
 * as for the auth routes (assets change, task 5.9).
 */
const UPLOAD_THROTTLE = { default: { limit: 30, ttl: 60_000 } };

type AssetVariant = "original" | "thumbnail";

function parseAssetId(id: string): string {
  const parsed = assetIdSchema.safeParse(id);
  if (!parsed.success) throw new AssetIdInvalidError();
  return parsed.data;
}

/** One query parameter as it arrives: absent, single or repeated. */
type QueryValue = string | string[] | undefined;

/** A single-valued query parameter — repeated ones are a client error. */
function single(value: QueryValue): string | undefined {
  if (Array.isArray(value)) {
    throw new BadRequestException("Repeated query parameters are not allowed");
  }
  return value;
}

function parsePage(value: QueryValue): number {
  const parsed = pageSchema.safeParse(single(value));
  if (!parsed.success) throw new BadRequestException("Invalid page");
  return parsed.data;
}

function parsePageSize(value: QueryValue): number {
  const parsed = pageSizeSchema.safeParse(single(value));
  if (!parsed.success) throw new BadRequestException("Invalid page size");
  return parsed.data;
}

/**
 * The folder listing filter: an existing folder id or "none" for the
 * uncategorized. A malformed value is a client error.
 */
function parseFolderFilter(value: QueryValue): FolderFilter | undefined {
  const raw = single(value);
  if (raw === undefined) return undefined;
  if (raw === "none") return "none";
  const parsed = assetIdSchema.safeParse(raw);
  if (!parsed.success) throw new BadRequestException("Invalid folder filter");
  return { id: parsed.data };
}

/** The upload destination folder: absent, or the id of an existing one
 * (the service refuses an unknown id before any byte moves). */
function parseFolderParam(value: QueryValue): string | undefined {
  const raw = single(value);
  if (raw === undefined) return undefined;
  const parsed = assetIdSchema.safeParse(raw);
  if (!parsed.success) throw new FolderNotFoundError();
  return parsed.data;
}

/** `If-None-Match` carries one or more entity tags, possibly weak. */
function etagMatches(ifNoneMatch: string, etag: string): boolean {
  const normalize = (tag: string): string => tag.trim().replace(/^W\//, "");
  const wanted = normalize(etag);
  return ifNoneMatch.split(",").some((tag) => normalize(tag) === wanted);
}

/** Inline display, with an ASCII fallback for older clients (RFC 6266). */
function contentDisposition(fileName: string): string {
  const fallback = fileName.replace(/[^\x20-\x7e]|["\\]/g, "_");
  return `inline; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

/** Discards whatever is left of a refused upload's body. */
function drain(request: AuthedRequest): void {
  if (request.readableEnded || request.destroyed) return;
  request.on("error", () => undefined);
  request.resume();
}

/**
 * The asset gateway (ARCHITECTURE §6): the single door to the asset
 * store. Uploads arrive as the raw request body — the bootstrap keeps
 * the body parsers off these routes — and downloads stream the stored
 * object straight to the client. The storage itself is never named in
 * a URL: an asset is `/api/assets/<id>`.
 */
@Controller("api/assets")
export class AssetsController {
  private readonly logger = new Logger(AssetsController.name);

  constructor(private readonly assets: AssetsService) {}

  @Put(":id/:fileName")
  @HttpCode(201)
  @Throttle(UPLOAD_THROTTLE)
  async upload(
    @Param("id") id: string,
    @Param("fileName") fileName: string,
    @Headers("content-length") contentLength: string | undefined,
    @Req() request: AuthedRequest,
    @Query("folder") folder: QueryValue,
  ): Promise<{ asset: unknown }> {
    const length =
      contentLength !== undefined && /^\d{1,15}$/.test(contentLength)
        ? Number(contentLength)
        : undefined;
    try {
      const asset = await this.assets.upload({
        id: parseAssetId(id),
        fileName,
        body: request,
        contentLength: length,
        userId: request.user!.id,
        folderId: parseFolderParam(folder),
      });
      return { asset };
    } catch (error) {
      // The refusal was decided while the client may still be sending.
      // Closing now would reset the connection and the client would see
      // a network failure instead of the reason (too large, wrong type):
      // the unread bytes are drained and discarded — no memory, the
      // server's request timeout bounds a client that never stops.
      drain(request);
      throw error;
    }
  }

  @Get()
  async list(
    @Query("page") page: string | string[] | undefined,
    @Query("pageSize") pageSize: string | string[] | undefined,
    @Query("folder") folder: QueryValue,
  ) {
    return this.assets.list(parsePage(page), parsePageSize(pageSize), parseFolderFilter(folder));
  }

  /** The mutable metadata of an asset: its folder and/or its display
   * name (the manager ergonomics round). */
  @Patch(":id")
  async patch(@Param("id") id: string, @Body() body: MoveAssetInput) {
    const input = moveAssetSchema.parse(body);
    const assetId = parseAssetId(id);
    let asset;
    if (input.folderId !== undefined) {
      asset = await this.assets.move(assetId, input.folderId);
    }
    if (input.fileName !== undefined) {
      asset = await this.assets.rename(assetId, input.fileName);
    }
    return { asset };
  }

  @Get(":id")
  async original(
    @Param("id") id: string,
    @Headers("if-none-match") ifNoneMatch: string | undefined,
    @Res() response: Response,
  ): Promise<void> {
    await this.serve(response, parseAssetId(id), "original", ifNoneMatch);
  }

  @Get(":id/thumbnail")
  async thumbnail(
    @Param("id") id: string,
    @Headers("if-none-match") ifNoneMatch: string | undefined,
    @Res() response: Response,
  ): Promise<void> {
    await this.serve(response, parseAssetId(id), "thumbnail", ifNoneMatch);
  }

  @Delete(":id")
  @HttpCode(204)
  async remove(@Param("id") id: string): Promise<void> {
    await this.assets.delete(parseAssetId(id));
  }

  private async serve(
    response: Response,
    id: string,
    variant: AssetVariant,
    ifNoneMatch: string | undefined,
  ): Promise<void> {
    const opened = await this.assets.open(id, variant);
    const etag = opened.etag;
    if (etag !== undefined && ifNoneMatch !== undefined && etagMatches(ifNoneMatch, etag)) {
      // The unread S3 response must be released, not just the wrapper.
      opened.close();
      response.status(304);
      response.setHeader("ETag", etag);
      response.setHeader("Cache-Control", IMMUTABLE_CACHE);
      response.end();
      return;
    }
    response.status(200);
    response.setHeader("Content-Type", opened.contentType);
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Content-Disposition", contentDisposition(opened.fileName));
    response.setHeader("Cache-Control", IMMUTABLE_CACHE);
    if (etag !== undefined) response.setHeader("ETag", etag);
    // Headers are sent by now: a broken transfer can only cut the
    // response short, never turn into a late error answer.
    opened.body.on("error", (error: Error) => {
      this.logger.warn(`Serving asset "${id}" (${variant}) failed: ${String(error)}`);
      response.destroy(error);
    });
    // A client that walks away mid-transfer must not keep the S3 socket
    // busy until the object finishes streaming: closing the response
    // releases the storage response. Harmless after a normal end.
    response.on("close", () => opened.close());
    opened.body.pipe(response);
  }
}
