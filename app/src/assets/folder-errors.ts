import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";

/**
 * Stable folder error codes (the packages/schemas error-codes contract):
 * the backend never formats a human message — the client translates
 * `errors.<code>`.
 */

/** The trimmed name is empty or beyond 80 characters. */
export class FolderNameInvalidError extends BadRequestException {
  constructor() {
    super({ code: "folder_name_invalid", message: "folder_name_invalid" });
  }
}

/** Another folder already carries that name (case-insensitively). */
export class FolderNameTakenError extends ConflictException {
  constructor() {
    super({ code: "folder_name_taken", message: "folder_name_taken" });
  }
}

/** No folder lives under that id. */
export class FolderNotFoundError extends NotFoundException {
  constructor() {
    super({ code: "folder_not_found", message: "folder_not_found" });
  }
}
