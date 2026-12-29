import { describe, expect, it } from "vitest";
import { dumpDatabase } from "./dump.js";
import { TEST_DATABASE_URL } from "../testing/test-db.js";
import {
  containerDumpCommand,
  inPostgresContainer,
  insideContainer,
  pgContainerId,
} from "../testing/test-postgres.js";

/**
 * The real `pg_dump` against the real server (design decision 1): the
 * binary of the run's Postgres container, of the server's own major. The
 * stream must be a dump `pg_restore` accepts — checked with the
 * container's own `pg_restore --list`. Skips explicitly where the
 * database is not a container this process can exec into.
 */
const suite = pgContainerId !== null ? describe : describe.skip;

/** The whole dump, as the pipeline's consumer would read it. */
async function collect(url: string): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of dumpDatabase(url, { command: containerDumpCommand() })) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

suite("dumpDatabase (integration)", () => {
  it("streams a dump of the test database that pg_restore --list accepts", async () => {
    const dump = await collect(insideContainer(TEST_DATABASE_URL));
    // The custom format's magic, before anything else.
    expect(dump.subarray(0, 5).toString("latin1")).toBe("PGDMP");
    expect(dump.length).toBeGreaterThan(1024);

    const list = await inPostgresContainer(["pg_restore", "--list"], dump);
    expect(list.stderr).toBe("");
    expect(list.code).toBe(0);
    // The schema and the data of the application's tables are in it.
    expect(list.stdout).toContain("TABLE DATA public entities");
    expect(list.stdout).toContain("TABLE DATA public settings");
  }, 60_000);

  it("rejects with pg_dump's own stderr when the server refuses the dump", async () => {
    const missing = insideContainer(TEST_DATABASE_URL).replace(
      /\/[^/?]+(\?.*)?$/,
      "/no_such_database$1",
    );
    await expect(collect(missing)).rejects.toThrow(/no_such_database.*does not exist/);
  }, 60_000);
});
