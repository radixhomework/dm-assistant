import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { z } from "zod";
import {
  createExternalRefSchema,
  createExternalSourceSchema,
  externalRefIdSchema,
  externalSourceIdSchema,
  refPurgeConfirmSchema,
  refPurgeQuerySchema,
  updateExternalRefSchema,
  updateExternalSourceSchema,
} from "@dm/schemas";
import { AdminGuard } from "../auth/admin.guard.js";
import { ExternalRefsService } from "./external-refs.service.js";

/** The structural shape of a multer upload (multer ships with
 * platform-express; only its memory buffer is read). */
type UploadedFile = { buffer: Buffer; size: number };

const MAX_IMPORT_BYTES = 2 * 1024 * 1024; // 2 MB — a links file, not a dataset

const importBodySchema = z.object({ sourceId: externalSourceIdSchema });

/**
 * The DM-wide catalogue read (external-references spec): every
 * authenticated DM account — the Reference channel is a writing aid,
 * not an administration surface. Disabled sources are excluded
 * server-side; filters by source, kind and name fragment.
 */
@Controller("api/external-refs")
export class ExternalRefsController {
  constructor(private readonly refs: ExternalRefsService) {}

  @Get()
  list(
    @Query("source") source?: string,
    @Query("kind") kind?: string,
    @Query("name") name?: string,
  ) {
    return this.refs.listEntries({
      sourceId: source || undefined,
      kind: kind || undefined,
      name: name || undefined,
    });
  }
}

/**
 * The render-time badges: the catalogue entries matching one record's
 * title, computed per sheet read. Lives on the records path for the
 * sheet's natural fetch, served by the external-refs module.
 */
@Controller("api/records")
export class RecordExternalRefsController {
  constructor(private readonly refs: ExternalRefsService) {}

  @Get(":slug/external-refs")
  refsForRecord(@Param("slug") slug: string) {
    return this.refs.refsForRecord(slug);
  }
}

/**
 * Administrator management of the reference-source registry: create,
 * edit (name, URL template), enable/disable. Not deletable — entries
 * reference their source.
 */
@Controller("api/admin/external-sources")
@UseGuards(AdminGuard)
export class ExternalSourcesAdminController {
  constructor(private readonly refs: ExternalRefsService) {}

  @Get()
  list() {
    return this.refs.listSources();
  }

  @Post()
  create(@Body() body: unknown) {
    const input = createExternalSourceSchema.parse(body);
    return this.refs.createSource(input);
  }

  @Patch(":id")
  update(@Param("id") id: string, @Body() body: unknown) {
    const sourceId = externalSourceIdSchema.parse(id);
    const input = updateExternalSourceSchema.parse(body);
    return this.refs.updateSource(sourceId, input);
  }
}

/**
 * Administrator management of the catalogue entries: create, edit,
 * delete, and the bulk JSON import targeted at one chosen source
 * (documented format — docs/external-references.md; human action,
 * charter rule 6).
 */
@Controller("api/admin/external-refs")
@UseGuards(AdminGuard)
export class ExternalRefsAdminController {
  constructor(private readonly refs: ExternalRefsService) {}

  @Post()
  create(@Body() body: unknown) {
    const input = createExternalRefSchema.parse(body);
    return this.refs.createEntry(input);
  }

  @Patch(":id")
  update(@Param("id") id: string, @Body() body: unknown) {
    const refId = externalRefIdSchema.parse(id);
    const input = updateExternalRefSchema.parse(body);
    return this.refs.updateEntry(refId, input);
  }

  @Delete(":id")
  @HttpCode(204)
  async remove(@Param("id") id: string): Promise<void> {
    const refId = externalRefIdSchema.parse(id);
    await this.refs.deleteEntry(refId);
  }

  /** The purge preview: the entries one source carries — the DM
   * selects and confirms before anything is deleted. */
  @Get("purge")
  purgePreview(@Query("sourceId") sourceId?: string) {
    const input = refPurgeQuerySchema.parse({ sourceId: sourceId ?? "" });
    return this.refs.purgePreview(input.sourceId);
  }

  /** The purge confirm: the accepted ids delete in one transaction,
   * only among the chosen source's rows. */
  @Post("purge")
  purgeConfirm(@Body() body: unknown) {
    const input = refPurgeConfirmSchema.parse(body);
    return this.refs.purgeConfirm(input.sourceId, input.ids);
  }

  @Post("import")
  @UseInterceptors(
    FileInterceptor("file", { limits: { fileSize: MAX_IMPORT_BYTES } }),
  )
  async importEntries(
    @UploadedFile() file?: UploadedFile,
    @Body() body?: unknown,
  ): Promise<unknown> {
    const { sourceId } = importBodySchema.parse(body ?? {});
    if (!file) {
      // The import origin is the JSON file — a request without one is
      // an unusable payload (stable code, translated client-side).
      throw new BadRequestException({
        code: "import_invalid_payload",
        message: "import_invalid_payload",
      });
    }
    return this.refs.importEntries(sourceId, file.buffer);
  }
}
