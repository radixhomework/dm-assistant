import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MIGRATIONS_FOLDER, runMigrations } from "./migrate.js";
import { TEST_DATABASE_URL, testClient } from "../testing/test-db.js";

/**
 * The startup migration (migrate-at-startup change): the application
 * brings its database up to date before it serves. Each spec runs on a
 * scratch database created for it — never the suite's own, which the
 * global setup already migrated.
 */
describe("runMigrations", () => {
  const scratch = `dm_migrate_${process.pid}`;
  const url = (database: string) => TEST_DATABASE_URL.replace(/\/[^/?]+(\?.*)?$/, `/${database}$1`);
  const connect = (database: string) => postgres(url(database), { max: 1 });

  const tablesOf = async (client: postgres.Sql) =>
    (
      await client`
        select table_name from information_schema.tables
        where table_schema = 'public' and table_name not like '\_\_drizzle%'
        order by table_name`
    ).map((row) => row.table_name);
  const appliedCount = async (client: postgres.Sql) =>
    Number(
      (
        await client`select count(*)::text as count from drizzle.__drizzle_migrations`
      )[0]?.count,
    );

  beforeAll(async () => {
    await testClient`CREATE DATABASE ${testClient(scratch)}`;
  });
  afterAll(async () => {
    await testClient`DROP DATABASE IF EXISTS ${testClient(scratch)} WITH (FORCE)`;
  });

  it("brings an empty database up to date, then applies nothing more", async () => {
    await runMigrations({ DATABASE_URL: url(scratch) });
    const client = connect(scratch);
    try {
      const tables = await tablesOf(client);
      for (const table of [
        "users",
        "settings",
        "entities",
        "proposals",
        "annotations",
        "mcp_tokens",
      ]) {
        expect(tables, table).toContain(table);
      }
      const journal = JSON.parse(
        await readFile(path.join(MIGRATIONS_FOLDER, "meta", "_journal.json"), "utf8"),
      ) as { entries: unknown[] };
      expect(await appliedCount(client)).toBe(journal.entries.length);
      // A second start — the common case — is a no-op.
      await runMigrations({ DATABASE_URL: url(scratch) });
      expect(await appliedCount(client)).toBe(journal.entries.length);
    } finally {
      await client.end();
    }
  });

  it("names the migration that cannot be applied, and applies nothing at all", async () => {
    const folder = await mkdtemp(path.join(os.tmpdir(), "dm-broken-"));
    const database = `${scratch}_broken`;
    await testClient`CREATE DATABASE ${testClient(database)}`;
    try {
      await mkdir(path.join(folder, "meta"));
      await writeFile(
        path.join(folder, "meta", "_journal.json"),
        JSON.stringify({
          version: "7",
          dialect: "postgresql",
          entries: [
            { idx: 0, version: "7", when: 10, tag: "0000_first", breakpoints: true },
            { idx: 1, version: "7", when: 20, tag: "0001_broken", breakpoints: true },
            { idx: 2, version: "7", when: 30, tag: "0002_after", breakpoints: true },
          ],
        }),
      );
      await writeFile(path.join(folder, "0000_first.sql"), "CREATE TABLE first_table (id int);");
      // A statement the database refuses, after one it accepts.
      await writeFile(
        path.join(folder, "0001_broken.sql"),
        "CREATE TABLE broken_table (id int NOT NULL);\nINSERT INTO broken_table DEFAULT VALUES;",
      );
      await writeFile(path.join(folder, "0002_after.sql"), "CREATE TABLE after_table (id int);");

      const failure = runMigrations(
        { DATABASE_URL: url(database) },
        { migrationsFolder: folder },
      );
      await expect(failure).rejects.toThrow(/^Migration 0001_broken failed/);
      const client = connect(database);
      try {
        // Every pending migration runs in one transaction: the database
        // is exactly as it was, the first one included.
        expect(await tablesOf(client)).toEqual([]);
      } finally {
        await client.end();
      }
    } finally {
      await testClient`DROP DATABASE ${testClient(database)} WITH (FORCE)`;
      await rm(folder, { recursive: true, force: true });
    }
  });
});
