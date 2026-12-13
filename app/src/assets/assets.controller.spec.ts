import type { Response } from "express";
import { PassThrough, Readable } from "node:stream";
import { BadRequestException, PayloadTooLargeException } from "@nestjs/common";
import "reflect-metadata";
import { PATH_METADATA } from "@nestjs/common/constants";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AssetsService, OpenedAsset } from "./assets.service.js";
import { AssetsController } from "./assets.controller.js";
import { FoldersController } from "./folders.controller.js";
import type { AuthedRequest } from "../auth/auth.guard.js";

function makeService(): vi.Mocked<AssetsService> {
  return {
    upload: vi.fn(async (input: { id: string; fileName: string; contentLength?: number }) => ({
      id: input.id,
      fileName: input.fileName,
      contentType: "image/png",
      size: input.contentLength ?? 0,
      width: 1,
      height: 1,
      uploadedAt: "2026-12-06T00:00:00.000Z",
      path: `/api/assets/${input.id}`,
      thumbnailPath: `/api/assets/${input.id}/thumbnail`,
      referenceCount: 0,
    })),
    list: vi.fn(async (page: number, pageSize: number) => ({ items: [], page, pageSize, total: 0 })),
    open: vi.fn(),
    delete: vi.fn(async () => undefined),
    updateMetadata: vi.fn(async () => ({ folder: null, displayName: "north keep" })),
  } as unknown as vi.Mocked<AssetsService>;
}

/**
 * A recording stand-in for the express response the gateway streams
 * to: a real writable (the body is piped into it and discarded) carrying
 * the response methods the controller uses.
 */
function makeResponse() {
  const state: {
    status: number;
    headers: Record<string, string>;
    ended: boolean;
    destroyed: Error | undefined;
    bytes: number;
  } = { status: 0, headers: {}, ended: false, destroyed: undefined, bytes: 0 };
  const stream = new PassThrough();
  stream.on("data", (part: Buffer) => {
    state.bytes += part.length;
  });
  const response = Object.assign(stream, {
    status(code: number) {
      state.status = code;
      return response;
    },
    setHeader(name: string, value: string) {
      state.headers[name.toLowerCase()] = value;
      return response;
    },
    end() {
      state.ended = true;
      return response;
    },
    destroy(error?: Error) {
      state.destroyed = error;
      return response;
    },
  }) as unknown as Response;
  return { response, state, stream };
}

const UUID = "9a4f0c1e-2b3d-4e5f-8a6b-7c8d9e0f1a2b";

describe("AssetsController", () => {
  let service: vi.Mocked<AssetsService>;
  let controller: AssetsController;

  beforeEach(() => {
    service = makeService();
    controller = new AssetsController(service);
  });

  describe("upload", () => {
    it("declares its throttle on the default throttler, for when the guard is wired", () => {
      // @nestjs/throttler keys the decorator's metadata on the handler by
      // throttler name (THROTTLER:LIMIT, THROTTLER:TTL); "default" is the
      // only throttler the application declares, and the constants are
      // not exported from the package root (assets change, task 5.9).
      const handler = AssetsController.prototype.upload;
      expect(Reflect.getMetadata("THROTTLER:LIMITdefault", handler)).toBe(30);
      expect(Reflect.getMetadata("THROTTLER:TTLdefault", handler)).toBe(60_000);
    });

    it("hands the raw request stream and the declared length to the service", async () => {
      const request = { user: { id: "user-1" } } as unknown as AuthedRequest;
      await controller.upload(UUID, "map.png", "1234", request);
      expect(service.upload).toHaveBeenCalledWith({
        id: UUID,
        fileName: "map.png",
        body: request,
        contentLength: 1234,
        userId: "user-1",
      });
    });

    it("ignores a malformed Content-Length header", async () => {
      await controller.upload(UUID, "map.png", "12, 34", { user: { id: "u" } } as unknown as AuthedRequest);
      expect(service.upload).toHaveBeenCalledWith(expect.objectContaining({ contentLength: undefined }));
    });

    it("refuses an id that is not a UUID", async () => {
      const request = {
        user: { id: "u" },
        readableEnded: false,
        destroyed: false,
        on: vi.fn(),
        resume: vi.fn(),
      } as unknown as AuthedRequest;
      await expect(controller.upload("not-a-uuid", "map.png", undefined, request)).rejects.toMatchObject({
        status: 400,
      });
      expect(service.upload).not.toHaveBeenCalled();
    });

    it("drains the unread body of a refused upload", async () => {
      service.upload.mockRejectedValueOnce(new PayloadTooLargeException());
      const request = {
        user: { id: "u" },
        readableEnded: false,
        destroyed: false,
        on: vi.fn(),
        resume: vi.fn(),
      } as unknown as AuthedRequest;
      await expect(controller.upload(UUID, "map.png", undefined, request)).rejects.toThrow(
        PayloadTooLargeException,
      );
      expect(request.resume).toHaveBeenCalledTimes(1);
    });

    it("does not drain a body already consumed", async () => {
      service.upload.mockRejectedValueOnce(new PayloadTooLargeException());
      const request = {
        user: { id: "u" },
        readableEnded: true,
        destroyed: false,
        resume: vi.fn(),
      } as unknown as AuthedRequest;
      await expect(controller.upload(UUID, "map.png", undefined, request)).rejects.toThrow();
      expect(request.resume).not.toHaveBeenCalled();
    });
  });

  describe("serving", () => {
    const opened = (etag: string | undefined, close = vi.fn()): OpenedAsset => ({
      fileName: "carte du nord.png",
      contentType: "image/png",
      body: Readable.from([]),
      etag,
      close,
    });

    it("streams the object with its type, the security headers and the immutable cache policy", async () => {
      service.open.mockResolvedValueOnce(opened('"abc"'));
      const { response, state } = makeResponse();
      await controller.original(UUID, undefined, response);
      expect(service.open).toHaveBeenCalledWith(UUID, "original");
      expect(state.status).toBe(200);
      expect(state.headers["content-type"]).toBe("image/png");
      expect(state.headers["x-content-type-options"]).toBe("nosniff");
      expect(state.headers["cache-control"]).toBe("private, max-age=31536000, immutable");
      expect(state.headers.etag).toBe('"abc"');
      expect(state.headers["content-disposition"]).toBe(
        "inline; filename=\"carte du nord.png\"; filename*=UTF-8''carte%20du%20nord.png",
      );
      expect(state.bytes).toBe(0); // the empty test stream carried nothing
    });

    it("answers 304 without transferring the bytes on a matching If-None-Match", async () => {
      // The unread S3 response is released, not just the wrapper.
      const close = vi.fn();
      service.open.mockResolvedValueOnce(opened('"abc"', close));
      const { response, state } = makeResponse();
      await controller.original(UUID, 'W/"abc"', response);
      expect(state.status).toBe(304);
      expect(state.ended).toBe(true);
      expect(close).toHaveBeenCalledTimes(1);
      expect(state.headers["cache-control"]).toBe("private, max-age=31536000, immutable");
    });

    it("releases the storage response when the client cancels mid-transfer", async () => {
      const close = vi.fn();
      service.open.mockResolvedValueOnce(opened('"abc"', close));
      const { response, stream } = makeResponse();
      await controller.thumbnail(UUID, undefined, response);
      expect(close).not.toHaveBeenCalled();
      stream.emit("close");
      expect(close).toHaveBeenCalledTimes(1);
    });

    it("serves the bytes when the entity tag does not match", async () => {
      service.open.mockResolvedValueOnce(opened('"abc"'));
      const { response, state } = makeResponse();
      await controller.thumbnail(UUID, '"zzz"', response);
      expect(state.status).toBe(200);
      expect(service.open).toHaveBeenCalledWith(UUID, "thumbnail");
    });

    it("serves the thumbnail as WebP whatever the original type", async () => {
      service.open.mockResolvedValueOnce({ ...opened('"abc"'), contentType: "image/webp" });
      const { response, state } = makeResponse();
      await controller.thumbnail(UUID, undefined, response);
      expect(state.headers["content-type"]).toBe("image/webp");
    });

    it("keeps an ASCII-safe file name fallback for non-ASCII names", async () => {
      service.open.mockResolvedValueOnce({ ...opened('"abc"'), fileName: 'ré"sumé\\.png' });
      const { response, state } = makeResponse();
      await controller.original(UUID, undefined, response);
      expect(state.headers["content-disposition"]).toContain('filename="r__sum__.png"');
      expect(state.headers["content-disposition"]).toContain("filename*=UTF-8''r%C3%A9%22sum%C3%A9%5C.png");
    });

    it("refuses an id that is not a UUID without reaching the service", async () => {
      const { response } = makeResponse();
      await expect(controller.thumbnail("nope", undefined, response)).rejects.toMatchObject({ status: 400 });
      await expect(controller.remove("nope")).rejects.toMatchObject({ status: 400 });
      expect(service.open).not.toHaveBeenCalled();
      expect(service.delete).not.toHaveBeenCalled();
    });
  });

  describe("listing", () => {
    it("defaults to the first page of the default size", async () => {
      await controller.list(undefined, undefined);
      expect(service.list).toHaveBeenCalledWith(1, 60, undefined);
    });

    it("passes the page parameters through", async () => {
      await controller.list("3", "25");
      expect(service.list).toHaveBeenCalledWith(3, 25, undefined);
    });

    it("refuses malformed or repeated page parameters", async () => {
      await expect(controller.list("0", undefined)).rejects.toThrow(BadRequestException);
      await expect(controller.list("1", "500")).rejects.toThrow(BadRequestException);
      await expect(controller.list(["1", "2"], undefined)).rejects.toThrow(BadRequestException);
      expect(service.list).toHaveBeenCalledTimes(0);
    });
  });

  it("is mounted under /api/assets", () => {
    expect(Reflect.getMetadata(PATH_METADATA, AssetsController)).toBe("api/assets");
  });
});

/** The folder endpoints (asset-folders capability): the controller is
 * a thin mapper — parse, delegate, wrap. The service stands in. */
describe("folder endpoints", () => {
  let foldersService: { create: ReturnType<typeof vi.fn>; rename: ReturnType<typeof vi.fn>; delete: ReturnType<typeof vi.fn>; list: ReturnType<typeof vi.fn> };
  let controller: FoldersController;

  beforeEach(() => {
    foldersService = {
      create: vi.fn(async (name: string) => ({ id: UUID, name, assetCount: 0 })),
      rename: vi.fn(async () => ({ id: UUID, name: "Renamed", assetCount: 2 })),
      delete: vi.fn(async () => ({ moved: 3 })),
      list: vi.fn(async () => ({
        folders: [{ id: UUID, name: "Maps", assetCount: 1 }],
        uncategorizedCount: 2,
        totalCount: 3,
      })),
    };
    controller = new FoldersController(foldersService as never);
  });

  it("creates a folder and wraps it", async () => {
    const answer = await controller.create({ name: "  Maps  " });
    expect(foldersService.create).toHaveBeenCalledWith("Maps");
    expect(answer).toEqual({ folder: { id: UUID, name: "Maps", assetCount: 0 } });
  });

  it("lists folders with the library's aggregate counts", async () => {
    await expect(controller.list()).resolves.toEqual({
      folders: [{ id: UUID, name: "Maps", assetCount: 1 }],
      uncategorizedCount: 2,
      totalCount: 3,
    });
  });

  it("renames a folder", async () => {
    const answer = await controller.rename(UUID, { name: "Renamed" });
    expect(foldersService.rename).toHaveBeenCalledWith(UUID, "Renamed");
    expect(answer).toEqual({ folder: { id: UUID, name: "Renamed", assetCount: 2 } });
  });

  it("deletes a folder answering with the moved count", async () => {
    await expect(controller.delete(UUID)).resolves.toEqual({ moved: 3 });
    expect(foldersService.delete).toHaveBeenCalledWith(UUID);
  });

  it("answers a malformed name with folder_name_invalid, not a server error", async () => {
    // The schema trims and bounds the name: a body of the wrong shape
    // is the name error itself, with its stable code (PR #15 review).
    for (const body of [{ name: "  " }, { name: "x".repeat(81) }, {}, { name: 5 }, null, undefined]) {
      await expect(controller.create(body as never)).rejects.toMatchObject({
        status: 400,
        response: { code: "folder_name_invalid" },
      });
      await expect(controller.rename(UUID, body as never)).rejects.toMatchObject({
        status: 400,
        response: { code: "folder_name_invalid" },
      });
    }
    expect(foldersService.create).not.toHaveBeenCalled();
    expect(foldersService.rename).not.toHaveBeenCalled();
  });

  it("answers a folder id that is not a UUID with folder_not_found, before any query", async () => {
    // Handed to the database as-is, such an id fails the UUID column
    // and turns into a server error.
    for (const id of ["bad", "", "9a4f0c1e-2b3d-4e5f-8a6b-7c8d9e0f1a2zz"]) {
      await expect(controller.rename(id, { name: "X" })).rejects.toMatchObject({
        status: 404,
        response: { code: "folder_not_found" },
      });
      await expect(controller.delete(id)).rejects.toMatchObject({
        status: 404,
        response: { code: "folder_not_found" },
      });
    }
    expect(foldersService.rename).not.toHaveBeenCalled();
    expect(foldersService.delete).not.toHaveBeenCalled();
  });
});

describe("AssetsController folder routes", () => {
  let service: vi.Mocked<AssetsService>;
  let controller: AssetsController;
  const request = { user: { id: "8fcf0d98-7a53-40ad-b33d-9a2743a58559" }, readableEnded: true } as unknown as AuthedRequest;

  beforeEach(() => {
    service = makeService();
    controller = new AssetsController(service);
  });

  it("maps the upload folder query onto the upload input", async () => {
    await controller.upload(UUID, "map.png", "10", request);
    expect(service.upload).toHaveBeenCalledWith(expect.objectContaining({ folderId: undefined }));
    await controller.upload(UUID, "map.png", "10", request, UUID);
    expect(service.upload).toHaveBeenLastCalledWith(expect.objectContaining({ folderId: UUID }));
  });

  it("maps the folder listing filter", async () => {
    await controller.list("1", "60", "none");
    expect(service.list).toHaveBeenLastCalledWith(1, 60, "none");
    await controller.list("1", "60", UUID);
    expect(service.list).toHaveBeenLastCalledWith(1, 60, { id: UUID });
    await controller.list("1", "60", undefined);
    expect(service.list).toHaveBeenLastCalledWith(1, 60, undefined);
  });

  it("refuses a malformed folder filter and an unknown upload folder with the stable codes", async () => {
    await expect(controller.list("1", "60", "not-a-uuid")).rejects.toMatchObject({
      response: { statusCode: 400 },
    });
    await expect(controller.upload(UUID, "map.png", "10", request, "not-a-uuid")).rejects.toMatchObject({
      response: { code: "folder_not_found" },
    });
  });

  it("updates the metadata through PATCH, both changes in one call", async () => {
    await controller.patch(UUID, { folderId: null });
    expect(service.updateMetadata).toHaveBeenLastCalledWith(UUID, { folderId: null });
    await controller.patch(UUID, { folderId: UUID });
    expect(service.updateMetadata).toHaveBeenLastCalledWith(UUID, { folderId: UUID });
    await controller.patch(UUID, { fileName: "north keep" });
    expect(service.updateMetadata).toHaveBeenLastCalledWith(UUID, { fileName: "north keep" });
    // A request changing both reaches the service as one call: the two
    // changes are written together or not at all (PR #15 review).
    await controller.patch(UUID, { folderId: UUID, fileName: "north keep" });
    expect(service.updateMetadata).toHaveBeenLastCalledWith(UUID, {
      folderId: UUID,
      fileName: "north keep",
    });
  });

  it("answers a malformed metadata body as a client error, without reaching the service", async () => {
    // Nothing to update, a folder id that is not a UUID, a blank name,
    // a missing or a non-object body: the schema is checked here, as
    // the page parameters are — not left to a server error.
    for (const body of [{}, { folderId: "not-a-uuid" }, { fileName: "  " }, null, undefined, "junk"]) {
      await expect(controller.patch(UUID, body as never)).rejects.toMatchObject({ status: 400 });
    }
    await expect(controller.patch("not-a-uuid", { folderId: null })).rejects.toMatchObject({
      response: { code: "asset_id_invalid" },
    });
    expect(service.updateMetadata).not.toHaveBeenCalled();
  });

  it("exposes the folder routes under api/folders", () => {
    const path = Reflect.getMetadata(PATH_METADATA, FoldersController);
    expect(path).toBe("api/folders");
  });
});
