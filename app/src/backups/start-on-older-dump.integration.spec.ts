import { spawn, type ChildProcess } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  TEST_DATABASE_URL,
  dropDatabase,
  recreateDatabase,
  withDatabase,
} from "../testing/test-db.js";
import {
  containerDumpCommand,
  inPostgresContainer,
  insideContainer,
  NO_PG_CONTAINER,
  pgContainerId,
} from "../testing/test-postgres.js";
import { dumpDatabase } from "./dump.js";

/**
 * The restored instance starts on its own (design decision 10): a dump
 * of a database a few migrations behind, restored into an empty one, and
 * the built application started against it. It must apply the pending
 * migrations — visible in the schema, not only in a 200 — and serve.
 *
 * Container mode only: the dump is the server container's pg_dump.
 * Skips explicitly elsewhere. Like the cold-start spec, it needs a built
 * application (`dist/main.js`).
 */
const suite = pgContainerId !== null ? describe : describe.skip;
if (pgContainerId === null) {
  console.warn(`Start on an older dump: skipped — ${NO_PG_CONTAINER}`);
}

const PORT = 3962;
const MAIN = fileURLToPath(new URL("../../dist/main.js", import.meta.url));
/** app/src/backups → app/drizzle, the migrations the image ships. */
const MIGRATIONS = fileURLToPath(new URL("../../drizzle", import.meta.url));

type Journal = { entries: Array<{ idx: number; when: number; tag: string }> };

/**
 * A migrations folder holding every entry up to the newest migration
 * that adds a column, that one left out with all that follow it: what
 * the start must apply has to be visible in the schema. A migration
 * that moves data only (a backfill, a slug rewrite) proves nothing
 * there, however recent it is.
 */
function olderMigrations(): { folder: string; lastTag: string; pending: number } {
  const source = JSON.parse(readFileSync(join(MIGRATIONS, "meta", "_journal.json"), "utf8")) as Journal;
  const firstLeftOut = source.entries.findLastIndex(
    ({ tag }) => addedColumns(join(MIGRATIONS, `${tag}.sql`)).length > 0,
  );
  expect(firstLeftOut).toBeGreaterThan(0);
  const kept = source.entries.slice(0, firstLeftOut);
  const folder = mkdtempSync(join(tmpdir(), "dm-older-schema-"));
  mkdirSync(join(folder, "meta"));
  writeFileSync(join(folder, "meta", "_journal.json"), JSON.stringify({ ...source, entries: kept }));
  for (const { tag } of kept) {
    copyFileSync(join(MIGRATIONS, `${tag}.sql`), join(folder, `${tag}.sql`));
  }
  return { folder, lastTag: source.entries[firstLeftOut]!.tag, pending: source.entries.length - firstLeftOut };
}

/** The columns a migration adds: `(table, column)` pairs. */
function addedColumns(sqlFile: string): Array<[string, string]> {
  const statements = readFileSync(sqlFile, "utf8");
  return [...statements.matchAll(/ALTER TABLE "([^"]+)" ADD COLUMN "([^"]+)"/g)].map(
    ([, table, column]) => [table!, column!],
  );
}

async function countJournalEntries(url: string): Promise<number> {
  const connection = postgres(url, { max: 1 });
  try {
    const [row] = await connection<Array<{ n: number }>>`
      SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations`;
    return row!.n;
  } finally {
    await connection.end();
  }
}

async function columnsOf(url: string, table: string): Promise<string[]> {
  const connection = postgres(url, { max: 1 });
  try {
    const rows = await connection<Array<{ column: string }>>`
      SELECT column_name AS column FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = ${table} ORDER BY ordinal_position`;
    return rows.map((row) => row.column);
  } finally {
    await connection.end();
  }
}

async function isUp(): Promise<boolean> {
  try {
    return (
      await fetch(`http://127.0.0.1:${PORT}/api/bootstrap`, { signal: AbortSignal.timeout(2_000) })
    ).ok;
  } catch {
    return false;
  }
}

suite("the restored instance starts on an older dump", () => {
  const scratch = `dm_older_schema_${process.pid}`;
  const url = withDatabase(TEST_DATABASE_URL, scratch);
  /** What the older database held, for the assertions after the start. */
  let olderState: { entries: number; added: Array<[string, string]>; pending: number };
  let folder: string;
  let server: ChildProcess | undefined;
  let log = "";

  beforeAll(async () => {
    const older = olderMigrations();
    folder = older.folder;
    await recreateDatabase(TEST_DATABASE_URL, scratch);
    const added = addedColumns(join(MIGRATIONS, `${older.lastTag}.sql`));

    // A database `pending` migrations behind, journal entries included.
    await migrate(drizzle(postgres(url, { max: 1 })), { migrationsFolder: folder });
    const entries = await countJournalEntries(url);
    for (const [table, column] of added) {
      expect(await columnsOf(url, table)).not.toContain(column);
    }

    // Its dump, then an empty database with the dump restored in it.
    const chunks: Buffer[] = [];
    for await (const chunk of dumpDatabase(insideContainer(url), {
      command: containerDumpCommand(),
    })) {
      chunks.push(chunk as Buffer);
    }
    await recreateDatabase(TEST_DATABASE_URL, scratch);
    const restored = await inPostgresContainer(
      ["pg_restore", "-h", "localhost", "-U", "dm", "-d", scratch, "--no-owner", "--no-privileges"],
      Buffer.concat(chunks),
    );
    expect(restored.code).toBe(0);
    expect(restored.stderr).toBe("");
    expect(await countJournalEntries(url)).toBe(entries);
    olderState = { entries, added, pending: older.pending };
  }, 60_000);

  afterAll(async () => {
    server?.kill();
    await dropDatabase(TEST_DATABASE_URL, scratch);
    if (folder) rmSync(folder, { recursive: true, force: true });
  }, 60_000);

  it("applies the pending migration before serving, and the change is in the schema", async () => {
    // The built application starts on the restored database.
    server = spawn(process.execPath, [MAIN], {
      env: {
        ...process.env,
        PORT: String(PORT),
        DATABASE_URL: url,
        // Nothing reaches the store during a start.
        S3_ENDPOINT: "http://127.0.0.1:1",
        SESSION_SECRET: "dev-only-session-secret",
        COOKIE_SECURE: "false",
        // Backups off: this start is about the database alone.
        BACKUP_S3_BUCKET: "",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    for (const stream of [server.stdout, server.stderr]) {
      stream?.on("data", (chunk: Buffer) => {
        log += chunk.toString();
      });
    }
    const deadline = Date.now() + 30_000;
    while (!(await isUp())) {
      if (server.exitCode !== null) throw new Error(`The application exited:\n${log}`);
      if (Date.now() > deadline) throw new Error(`The application never answered:\n${log}`);
      await delay(250);
    }

    // The journal entries left out are the ones applied, all of them.
    expect(await countJournalEntries(url)).toBe(olderState.entries + olderState.pending);
    for (const [table, column] of olderState.added) {
      expect(await columnsOf(url, table)).toContain(column);
    }
    expect(log).toMatch(/Database migrations are up to date/);

    const response = await fetch(`http://127.0.0.1:${PORT}/api/bootstrap`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ adminExists: false });
  }, 120_000);
});
