import { z } from "zod";

/**
 * Asset organization folders (asset-folders capability): flat, named
 * groups of the library. Names are trimmed and unique per instance
 * case-insensitively — the uniqueness itself is a database index on
 * `lower(name)`; the schema only guarantees the shape.
 */

/** Trimmed folder name: at least one non-space character, at most 80. */
export const folderNameSchema = z
  .string()
  .transform((value) => value.trim())
  .pipe(z.string().min(1).max(80));

export const createFolderSchema = z.object({ name: folderNameSchema });
export type CreateFolderInput = z.infer<typeof createFolderSchema>;

export const renameFolderSchema = z.object({ name: folderNameSchema });
export type RenameFolderInput = z.infer<typeof renameFolderSchema>;

/** A folder move: the only mutable field of an asset. */
export const moveAssetSchema = z.object({
  folderId: z.uuid().nullable(),
});
export type MoveAssetInput = z.infer<typeof moveAssetSchema>;
