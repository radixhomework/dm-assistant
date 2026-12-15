import { Module } from "@nestjs/common";
import type { Env } from "@dm/schemas";
import { ENV } from "../config/env.js";
import { SettingsModule } from "../settings/settings.module.js";
import { AssetsController } from "./assets.controller.js";
import { AssetsService } from "./assets.service.js";
import { FoldersController } from "./folders.controller.js";
import { FoldersService } from "./folders.service.js";
import { createS3Client, S3, StorageService } from "./storage.service.js";

/**
 * Assets (ARCHITECTURE §6): the backend gateway to the internal asset
 * store. The store is an implementation detail behind `/api/assets` —
 * it is never exposed, never named in a URL.
 */
@Module({
  imports: [SettingsModule],
  controllers: [AssetsController, FoldersController],
  providers: [
    {
      provide: S3,
      inject: [ENV],
      useFactory: (env: Env) => createS3Client(env),
    },
    StorageService,
    AssetsService,
    FoldersService,
  ],
  // The coherence audit (audit module) reuses the storage primitives
  // for the asset cross-check — the gateway stays the only writer.
  exports: [StorageService],
})
export class AssetsModule {}
