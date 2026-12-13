import { Inject, Injectable } from "@nestjs/common";
import { asc, eq, isNull, sql } from "drizzle-orm";
import { isUniqueViolation } from "../database/unique-violation.js";
import type { Db } from "../database/database.module.js";
import { DB } from "../database/database.module.js";
import { assets, folders } from "../database/schema.js";
import {
  FolderNameInvalidError,
  FolderNameTakenError,
  FolderNotFoundError,
} from "./folder-errors.js";

export type FolderView = {
  id: string;
  name: string;
  assetCount: number;
};

/** The whole listing: the folders, and the two aggregate counts the
 * manager shows beside "all assets" and "uncategorized" (PR #15
 * review). */
export type FolderList = {
  folders: FolderView[];
  uncategorizedCount: number;
  totalCount: number;
};

/**
 * Organization folders for the asset library (asset-folders
 * capability): flat, named, unique per instance case-insensitively.
 * Pure grouping — a folder deletion never deletes assets (SET NULL
 * returns them to uncategorized), and the assets' gateway path never
 * depends on the folder, so record references survive any move.
 */
@Injectable()
export class FoldersService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async create(rawName: string): Promise<FolderView> {
    const name = normalizeName(rawName);
    try {
      const [row] = await this.db.insert(folders).values({ name }).returning();
      return this.toView(row!, 0);
    } catch (error) {
      if (isUniqueViolation(error)) throw new FolderNameTakenError();
      throw error;
    }
  }

  async rename(id: string, rawName: string): Promise<FolderView> {
    const name = normalizeName(rawName);
    await this.assertExists(id);
    try {
      const [row] = await this.db
        .update(folders)
        .set({ name })
        .where(eq(folders.id, id))
        .returning();
      // Deleted between the check above and the write.
      if (!row) throw new FolderNotFoundError();
      const count = await this.assetCount(id);
      return this.toView(row, count);
    } catch (error) {
      if (isUniqueViolation(error)) throw new FolderNameTakenError();
      throw error;
    }
  }

  /**
   * Deletes the folder only: its assets return to uncategorized, never
   * deleted. The answer counts the assets this deletion actually
   * uncategorized: the folder row is locked first, so an upload or a
   * move that reaches its write meanwhile waits, then finds no folder.
   */
  async delete(id: string): Promise<{ moved: number }> {
    return this.db.transaction(async (tx) => {
      const [folder] = await tx
        .select({ id: folders.id })
        .from(folders)
        .where(eq(folders.id, id))
        .for("update");
      if (!folder) throw new FolderNotFoundError();
      const uncategorized = await tx
        .update(assets)
        .set({ folderId: null })
        .where(eq(assets.folderId, id))
        .returning({ id: assets.id });
      await tx.delete(folders).where(eq(folders.id, id));
      return { moved: uncategorized.length };
    });
  }

  async list(): Promise<FolderList> {
    // One repeatable-read snapshot: the per-folder counts and the two
    // aggregates cannot answer from different states of the assets
    // (PR #15 review).
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`set transaction isolation level repeatable read`);
      return this.listFrom(tx);
    });
  }

  private async listFrom(db: Db): Promise<FolderList> {
    const rows = await db
      .select({
        id: folders.id,
        name: folders.name,
        assetCount: sql<number>`count(${assets.id})::int`,
      })
      .from(folders)
      .leftJoin(assets, eq(assets.folderId, folders.id))
      .groupBy(folders.id, folders.name, folders.createdAt)
      .orderBy(asc(folders.name));
    const [uncategorized] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(assets)
      .where(isNull(assets.folderId));
    const [total] = await db.select({ n: sql<number>`count(*)::int` }).from(assets);
    return {
      folders: rows.map((row) => this.toView(row, Number(row.assetCount))),
      uncategorizedCount: Number(uncategorized?.n ?? 0),
      totalCount: Number(total?.n ?? 0),
    };
  }

  /** The existence check the upload destination and moves rely on. */
  async assertExists(id: string): Promise<void> {
    const [row] = await this.db
      .select({ id: folders.id })
      .from(folders)
      .where(eq(folders.id, id))
      .limit(1);
    if (!row) throw new FolderNotFoundError();
  }

  private async assetCount(id: string): Promise<number> {
    const rows = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(assets)
      .where(eq(assets.folderId, id));
    return Number(rows[0]?.n ?? 0);
  }

  private toView(row: { id: string; name: string }, assetCount: number): FolderView {
    return { id: row.id, name: row.name, assetCount };
  }
}

/** Trim + case-fold for the uniqueness rule (unique index on lower). */
export function normalizeName(raw: string): string {
  const name = raw.trim();
  if (name.length === 0 || name.length > 80) throw new FolderNameInvalidError();
  return name;
}
