import postgres from "postgres";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { lastAppliedMigrationTag, MIGRATIONS_FOLDER } from "../database/migrate.js";
import { appliedSchemaTag, manifestOf } from "./manifest.js";
import { TEST_DATABASE_URL } from "../testing/test-db.js";

/**
 * The manifest of an archive (on-demand-backup, task 2.2): its JSON for
 * each kind, and the schema tag read from the test database — the tag
 * of the last migration it applied, as the journal names it.
 */
describe("manifestOf", () => {
  const at = new Date("2027-01-02T03:00:00.000Z");

  it.each(["scheduled", "manual"] as const)("pins the JSON of a %s backup", (kind) => {
    const manifest = manifestOf(kind, at, "0018_hierarchy_slug_prefix");
    expect(JSON.parse(JSON.stringify(manifest))).toEqual({
      format: 1,
      kind,
      takenAt: "2027-01-02T03:00:00.000Z",
      schema: "0018_hierarchy_slug_prefix",
    });
  });

  it("says when the database applied no migration", () => {
    expect(manifestOf("manual", at, null).schema).toBeNull();
  });
});

describe("the schema tag", () => {
  it("is the tag of the last migration the database applied", async () => {
    const journal = JSON.parse(
      readFileSync(join(MIGRATIONS_FOLDER, "meta", "_journal.json"), "utf8"),
    ) as { entries: Array<{ tag: string }> };
    const last = journal.entries.at(-1)!.tag;

    const client = postgres(TEST_DATABASE_URL, { max: 1 });
    try {
      expect(await lastAppliedMigrationTag(client)).toBe(last);
    } finally {
      await client.end();
    }
    expect(await appliedSchemaTag(TEST_DATABASE_URL)).toBe(last);
  });

  it("is null on a database that applied none, and one that has no migrations table", async () => {
    const name = `dm_manifest_${process.pid}`;
    const admin = postgres(withDatabase(TEST_DATABASE_URL, "postgres"), { max: 1 });
    try {
      await admin`DROP DATABASE IF EXISTS ${admin(name)} WITH (FORCE)`;
      await admin`CREATE DATABASE ${admin(name)}`;
      expect(await appliedSchemaTag(withDatabase(TEST_DATABASE_URL, name))).toBeNull();
    } finally {
      await admin`DROP DATABASE IF EXISTS ${admin(name)} WITH (FORCE)`;
      await admin.end();
    }
  });
});

function withDatabase(url: string, database: string): string {
  return url.replace(/\/[^/?]*(\?.*)?$/, `/${database}$1`);
}
