import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post } from "@nestjs/common";
import { createFolderSchema, renameFolderSchema, type CreateFolderInput, type RenameFolderInput } from "@dm/schemas";
import { FoldersService } from "./folders.service.js";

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
  async create(@Body() body: CreateFolderInput) {
    const input = createFolderSchema.parse(body);
    return { folder: await this.folders.create(input.name) };
  }

  @Get()
  async list() {
    return { folders: await this.folders.list() };
  }

  @Patch(":id")
  async rename(@Param("id") id: string, @Body() body: RenameFolderInput) {
    const input = renameFolderSchema.parse(body);
    return { folder: await this.folders.rename(id, input.name) };
  }

  @Delete(":id")
  async delete(@Param("id") id: string) {
    return await this.folders.delete(id);
  }
}
