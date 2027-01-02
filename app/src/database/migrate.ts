import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import * as path from "node:path";
import { readFile } from "node:fs/promises";
import { envSchema, type Env } from "@dm/schemas";

/** The migrations, resolved from this file — `src/database` in the
 * sources, `dist/database` in the image — both under `app/`:
 * `app/drizzle` wherever the
 * process was started from — the command runs in `app/`, the image's
 * server from the repository root. */
export const MIGRATIONS_FOLDER = path.resolve(__dirname, "../../drizzle");

/**
 * Brings the database up to date: every migration the journal holds and
 * the database lacks, in order. The application runs it at startup,
 * before it serves anything, so no request ever meets a schema the
 * database does not carry — an instance on an empty database used to
 * answer 500 to its own setup. Drizzle's migrator takes no lock: the
 * stack runs one application, and the command below is a one-off.
 */
export async function runMigrations(
  env: Pick<Env, "DATABASE_URL">,
  options: { readonly migrationsFolder?: string } = {},
): Promise<void> {
  const migrationsFolder = options.migrationsFolder ?? MIGRATIONS_FOLDER;
  const client = postgres(env.DATABASE_URL, { max: 1, connect_timeout: 10 });
  const db = drizzle(client);

  try {
    await migrate(db, { migrationsFolder });
  } catch (error) {
    // Drizzle reports the failing statement, not its migration — and
    // applies every pending migration in ONE transaction, so a failure
    // leaves the database exactly as it was, whichever one failed. The
    // failing statement is looked up in the files still pending.
    const tag = await failedMigration(client, migrationsFolder, error);
    throw new Error(
      tag === null
        ? "Database migrations could not run"
        : `Migration ${tag} failed`,
      { cause: error },
    );
  } finally {
    await client.end();
  }
}

/** The journal's `when` of the last migration the database applied; -1 when none. */
async function appliedUpTo(client: postgres.Sql): Promise<number> {
  try {
    const [row] = await client<
      Array<{ last: string | number | null }>
    >`select max(created_at)::text as last from drizzle.__drizzle_migrations`;
    return row?.last === null || row?.last === undefined ? -1 : Number(row.last);
  } catch {
    // No migration table yet: nothing was applied.
    return -1;
  }
}

/**
 * The tag of the last migration the database applied — the schema the
 * data stands on, named as the journal names it. Null when none was
 * applied. A backup's manifest carries it (on-demand-backup): it is
 * what tells whether an archive predates a migration.
 */
export async function lastAppliedMigrationTag(
  client: postgres.Sql,
  migrationsFolder: string = MIGRATIONS_FOLDER,
): Promise<string | null> {
  const upTo = await appliedUpTo(client);
  const journal = JSON.parse(
    await readFile(path.join(migrationsFolder, "meta", "_journal.json"), "utf8"),
  ) as { entries: Array<{ tag: string; when: number }> };
  const applied = journal.entries.filter((entry) => entry.when <= upTo);
  return applied.at(-1)?.tag ?? null;
}

async function failedMigration(
  client: postgres.Sql,
  migrationsFolder: string,
  error: unknown,
): Promise<string | null> {
  const upTo = await appliedUpTo(client);
  const journal = JSON.parse(
    await readFile(path.join(migrationsFolder, "meta", "_journal.json"), "utf8"),
  ) as { entries: Array<{ tag: string; when: number }> };
  const pending = journal.entries.filter((entry) => entry.when > upTo);
  // postgres.js words a refused statement "Failed query: <sql>".
  const statement = /Failed query:\s*([\s\S]*?)(?:\nparams:|$)/
    .exec(error instanceof Error ? error.message : "")?.[1]
    ?.trim();
  for (const entry of pending) {
    const content = await readFile(path.join(migrationsFolder, `${entry.tag}.sql`), "utf8");
    if (statement !== undefined && content.includes(statement)) return entry.tag;
  }
  // No refused statement found (the database was not reached, or the
  // migrator's own bookkeeping failed): no migration is named.
  return null;
}

async function main(): Promise<void> {
  const env = envSchema.parse(process.env);
  await runMigrations(env);
  console.log("Migrations applied successfully");
}

// The command runs when the file is the entry point; the application
// imports `runMigrations` without it running.
if (require.main === module) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
}
