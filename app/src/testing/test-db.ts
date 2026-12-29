import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { NO_TEST_DATABASE, TEST_DATABASE_URL_VAR } from "./test-databases.js";

/**
 * The database the specs run against, chosen by the global setup
 * (test-databases change): a throwaway Postgres started for the run, or
 * the one `DM_TEST_DATABASE_URL` names. Never a default: the specs
 * TRUNCATE this database, so an unset variable stops the run instead of
 * letting it fall on the application's own database.
 */
export const TEST_DATABASE_URL = requiredTestDatabaseUrl();

function requiredTestDatabaseUrl(): string {
  const url = process.env[TEST_DATABASE_URL_VAR];
  if (url === undefined || url === "") {
    throw new Error(NO_TEST_DATABASE);
  }
  return url;
}

export const testClient = postgres(TEST_DATABASE_URL, {
  max: 5,
  idle_timeout: 2,
  connect_timeout: 10,
});

export const testDb = drizzle(testClient);

export async function resetTables(): Promise<void> {
  await testDb.execute(
    sql`TRUNCATE asset_references, assets, folders, relationships, entities, catalog_sources, external_refs, external_sources, sessions, users, settings, proposals, annotations, mcp_tokens CASCADE`,
  );
}

/**
 * The migration-seeded built-in Internal source: catalog_sources is
 * truncated between specs, so a spec exercising catalog provenance
 * re-seeds it (the service resolves the Internal row by its flag).
 */
export async function seedInternalSource(): Promise<void> {
  await testDb.execute(
    sql`INSERT INTO catalog_sources (name, internal) VALUES ('Internal', true)`,
  );
}

/**
 * A real token row with its owning account — a caller whose foreign
 * keys resolve, for the specs that create proposals or annotations.
 */
export async function seedMcpCaller(
  scope: "read" | "annotate" | "propose",
): Promise<{ tokenId: string; accountId: string; scope: typeof scope }> {
  const accountId = crypto.randomUUID();
  const tokenId = crypto.randomUUID();
  const username = `dm-${accountId.slice(0, 8)}`;
  const email = `${username}@instance.local`;
  const tokenHash = `hash-${tokenId}`;
  await testDb.execute(
    sql`INSERT INTO users (id, email, username, display_name, password_hash)
        VALUES (${accountId}, ${email}, ${username}, 'DM', 'x')`,
  );
  await testDb.execute(
    sql`INSERT INTO mcp_tokens (id, account_id, name, token_hash, scope, lifetime_days, expires_at)
        VALUES (${tokenId}, ${accountId}, 'harness', ${tokenHash}, ${scope}, 90, now() + interval '90 days')`,
  );
  return { tokenId, accountId, scope };
}

export async function closeTestClient(): Promise<void> {
  await testClient.end();
}

/** The database a connection URL names. */
export function databaseOf(url: string): string {
  return new URL(url).pathname.slice(1);
}

/** The same server, another database. */
export function withDatabase(url: string, name: string): string {
  const target = new URL(url);
  target.pathname = `/${name}`;
  return target.toString();
}

/** Drops `name`, its connections cut. A missing one is nothing to do. */
export async function dropDatabase(url: string, name: string): Promise<void> {
  const admin = postgres(withDatabase(url, "postgres"), { max: 1 });
  try {
    await admin`DROP DATABASE IF EXISTS ${admin(name)} WITH (FORCE)`;
  } finally {
    await admin.end();
  }
}

/**
 * Drops `name` — its connections cut — and creates it again, empty. A
 * dump brings its schema: restored into a merely truncated database, it
 * would collide with the tables still standing there.
 */
export async function recreateDatabase(url: string, name: string): Promise<void> {
  await dropDatabase(url, name);
  const admin = postgres(withDatabase(url, "postgres"), { max: 1 });
  try {
    await admin`CREATE DATABASE ${admin(name)}`;
  } finally {
    await admin.end();
  }
}
