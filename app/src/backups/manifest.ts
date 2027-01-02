import postgres from "postgres";
import type { BackupKind } from "@dm/schemas";
import { lastAppliedMigrationTag } from "../database/migrate.js";

/** Injection token of the schema tag reader: the real one, unless a spec provides its own. */
export const APPLIED_SCHEMA = "APP_APPLIED_SCHEMA";

/** Reads, from a database URL, the tag of the last migration it applied. */
export type SchemaTagFn = (databaseUrl: string) => Promise<string | null>;

/**
 * The manifest of a backup archive (on-demand-backup, design decision
 * 3): the first entry of every archive, stating what it is. Everything
 * in it is known before the first byte.
 */
export type BackupManifest = {
  /** Bumped when the archive's layout changes; a reader refuses what it does not know. */
  format: 1;
  kind: BackupKind;
  /** When the run began (ISO 8601, UTC). */
  takenAt: string;
  /**
   * The tag of the last migration the database had applied — the schema
   * the data stands on. It is what tells whether an archive predates a
   * migration: the question of a failed upgrade. Null on a database that
   * applied none.
   */
  schema: string | null;
};

export function manifestOf(kind: BackupKind, takenAt: Date, schema: string | null): BackupManifest {
  return { format: 1, kind, takenAt: takenAt.toISOString(), schema };
}

/** The tag of the last migration the database at `databaseUrl` applied. */
export const appliedSchemaTag: SchemaTagFn = async (databaseUrl) => {
  const client = postgres(databaseUrl, { max: 1, connect_timeout: 10 });
  try {
    return await lastAppliedMigrationTag(client);
  } finally {
    await client.end();
  }
}
