import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { envSchema } from "@dm/schemas";

// Service tests run against a real Postgres: the throwaway container locally
// (DATABASE_URL pointing at port 55432) and the CI service container.
export const testClient = postgres(envSchema.parse(process.env).DATABASE_URL, {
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
  await testDb.execute(
    sql`INSERT INTO users (id, email, username, display_name, password_hash)
        VALUES (${accountId}, ${`${username}@instance.local`}, ${username}, 'DM', 'x')`,
  );
  await testDb.execute(
    sql`INSERT INTO mcp_tokens (id, account_id, name, token_hash, scope)
        VALUES (${tokenId}, ${accountId}, 'harness', ${`hash-${tokenId}`}, ${scope})`,
  );
  return { tokenId, accountId, scope };
}

export async function closeTestClient(): Promise<void> {
  await testClient.end();
}
