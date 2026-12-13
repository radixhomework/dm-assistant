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

/**
 * The mutable metadata of an asset: its folder and/or its display
 * name (trimmed, non-empty; the stored extension is preserved
 * server-side). At least one field must be present.
 */
export const moveAssetSchema = z
  .object({
    folderId: z.uuid().nullable().optional(),
    fileName: z
      .string()
      .transform((value) => value.trim())
      .pipe(
        z
          .string()
          .min(1)
          .max(120)
          // PostgreSQL rejects NUL bytes in text values: refusing here
          // answers a client error where the write would be a fault.
          .refine((value) => !value.includes("\u0000"), { message: "NUL byte" }),
      )
      .optional(),
  })
  .refine((input) => input.folderId !== undefined || input.fileName !== undefined, {
    message: "nothing to update",
  });
export type MoveAssetInput = z.infer<typeof moveAssetSchema>;
