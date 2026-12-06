import {
  ConflictException,
  HttpException,
  NotFoundException,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from "@nestjs/common";

/**
 * Stable asset error codes (the packages/schemas error-codes contract):
 * the backend never formats a human message — the client translates
 * `errors.<code>`.
 */

/** The path parameter is not an asset id (not a UUID). */
export class AssetIdInvalidError extends HttpException {
  constructor() {
    super({ code: "asset_id_invalid", message: "asset_id_invalid" }, 400);
  }
}

/** An asset already lives under that id: assets are never rewritten. */
export class AssetIdTakenError extends ConflictException {
  constructor() {
    super({ code: "asset_id_taken", message: "asset_id_taken" });
  }
}

/** The upload crossed the instance's maximum upload size. */
export class AssetTooLargeError extends PayloadTooLargeException {
  constructor() {
    super({ code: "asset_too_large", message: "asset_too_large" });
  }
}

/** The bytes are not a decodable PNG, JPEG or WebP within the pixel limit. */
export class AssetTypeUnsupportedError extends UnsupportedMediaTypeException {
  constructor() {
    super({ code: "asset_type_unsupported", message: "asset_type_unsupported" });
  }
}

/** No asset under that id. */
export class AssetNotFoundError extends NotFoundException {
  constructor(id: string) {
    super({ code: "asset_not_found", message: "asset_not_found", id });
  }
}

/** Records still reference the asset: the answer names them. */
export class AssetInUseError extends ConflictException {
  constructor(records: Array<{ slug: string; title: string }>) {
    super({
      code: "asset_in_use",
      message: "asset_in_use",
      records,
    });
  }
}
