import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
} from "@nestjs/common";
import {
  createFolderSchema,
  renameFolderSchema,
} from "@dm/schemas";
import { z } from "zod";
import { FolderNameInvalidError, FolderNotFoundError } from "./folder-errors.js";
import { FoldersService } from "./folders.service.js";

const folderIdSchema = z.uuid();

/**
 * The path parameter must be a folder id. Anything else names no
 * folder: handed to the database as-is, it would fail the UUID column
 * and turn into a server error.
 */
function parseFolderId(id: string): string {
  const parsed = folderIdSchema.safeParse(id);
  if (!parsed.success) throw new FolderNotFoundError();
  return parsed.data;
}

/**
 * Folder CRUD (asset-folders capability): every authenticated account
 * manages folders, like assets — the P1 access rule. The deletion
 * answers with how many assets returned to uncategorized; it never
 * deletes an asset.
 */
@Controller("api/folders")
export class FoldersController {
  constructor(private readonly folders: FoldersService) {}

  @Post()
  @HttpCode(201)
  async create(@Body() body: unknown) {
    // The schema trims and bounds the name: a body of the wrong shape
    // is the name error itself, answered with its stable code.
    const parsed = createFolderSchema.safeParse(body);
    if (!parsed.success) throw new FolderNameInvalidError();
    return { folder: await this.folders.create(parsed.data.name) };
  }

  @Get()
  async list() {
    return { folders: await this.folders.list() };
  }

  @Patch(":id")
  async rename(@Param("id") id: string, @Body() body: unknown) {
    const parsed = renameFolderSchema.safeParse(body);
    if (!parsed.success) throw new FolderNameInvalidError();
    return { folder: await this.folders.rename(parseFolderId(id), parsed.data.name) };
  }

  @Delete(":id")
  async delete(@Param("id") id: string) {
    return await this.folders.delete(parseFolderId(id));
  }
}
