import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { S3Client } from "@aws-sdk/client-s3";
import { Test, type TestingModule } from "@nestjs/testing";
import { eq, sql } from "drizzle-orm";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { envSchema, type Env } from "@dm/schemas";
import { AppModule } from "../app.module.js";
import { AssetsService } from "../assets/assets.service.js";
import { createS3Client, StorageService } from "../assets/storage.service.js";
import { AnnotationsService } from "../annotations/annotations.service.js";
import { AuthService } from "../auth/auth.service.js";
import { MIGRATIONS_FOLDER } from "../database/migrate.js";
import { entities as entityRows } from "../database/schema.js";
import { EntitiesService } from "../entities/entities.service.js";
import { ProposalsService } from "../proposals/proposals.service.js";
import { RelationshipsService } from "../relationships/relationships.service.js";
import { ReviewService } from "../review/review.service.js";
import { UsersService } from "../users/users.service.js";
import {
  TEST_DATABASE_URL,
  databaseOf,
  dropDatabase,
  recreateDatabase,
  resetTables,
  testDb,
  withDatabase,
} from "../testing/test-db.js";
import {
  containerDumpCommand,
  inPostgresContainer,
  insideContainer,
  NO_PG_CONTAINER,
  pgContainerId,
} from "../testing/test-postgres.js";
import { emptyBucket, png, s3TestConfig, testBucket } from "../testing/test-s3.js";
import { entryBytes, readTar, type TarEntry } from "../testing/tar.js";
import { DUMP_DATABASE, dumpDatabase } from "./dump.js";
import { DUMP_ENTRY, MANIFEST_ENTRY } from "./archive.js";
import { BackupsService } from "./backups.service.js";
import { BackupLayout, backupStamp } from "./layout.js";

/**
 * The restore round trip (on-demand-backup, task 3.6), on the real
 * binaries: data and assets written, a backup taken by a real run, the
 * database dropped and the asset bucket emptied, then everything
 * restored from the archive as the runbook says — the newest marked
 * scheduled backup, `pg_restore` of its dump into an empty database, its
 * `assets/` entries copied back and nothing else. An asset deleted after
 * the dump was taken comes back with the record that references it. A
 * backup on demand restores the same way.
 *
 * Container mode only: pg_dump and pg_restore are the server container's
 * own. Skips explicitly elsewhere.
 */
const suite = pgContainerId !== null ? describe : describe.skip;
if (pgContainerId === null) {
  console.warn(`Restore round trip: skipped — ${NO_PG_CONTAINER}`);
}

const PREFIX = "dm-assistant-restore";
const layout = new BackupLayout(PREFIX);
const PASSWORD = "a-long-enough-passphrase";
const ASSET_ID = "7c2d9e4a-1b3c-4d5e-8f90-1234567890ab";

type RowCounts = Record<string, number>;

const sha256 = (buffer: Buffer): string => createHash("sha256").update(buffer).digest("hex");

const entryNamed = (entries: TarEntry[], name: string): TarEntry => {
  const entry = entries.find((candidate) => candidate.name === name);
  if (entry === undefined) throw new Error(`The archive holds no entry "${name}"`);
  return entry;
};

suite("Restore round trip (integration)", () => {
  let moduleRef: TestingModule;
  let backups: BackupsService;
  let storage: StorageService;
  let assets: AssetsService;
  let entities: EntitiesService;
  let relationships: RelationshipsService;
  let proposals: ProposalsService;
  let annotations: AnnotationsService;
  let review: ReviewService;
  let auth: AuthService;
  let client: S3Client;
  let assetBucket: string;
  let backupBucket: string;

  /** Armed by the spec before a run: the listing of the images then waits —
   * the dump is taken by then — so the spec writes while the run is going. */
  let holdAtListing = false;
  let releaseListing: () => void = () => undefined;
  let announceListingHeld: () => void = () => undefined;

  const keysUnder = async (bucket: string, prefix: string): Promise<string[]> =>
    (await storage.listObjects(bucket, prefix)).map((object) => object.key).sort();

  async function readObject(bucket: string, key: string): Promise<Buffer> {
    const stored = await storage.get(bucket, key);
    const chunks: Buffer[] = [];
    for await (const chunk of stored.body) chunks.push(chunk as Buffer);
    stored.close();
    return Buffer.concat(chunks);
  }

  async function fieldsOf(entityId: string): Promise<unknown> {
    const [row] = await testDb
      .select({ fields: entityRows.fields })
      .from(entityRows)
      .where(eq(entityRows.id, entityId));
    return row!.fields;
  }

  /** Every row of every table, by `schema.table` — the exact counts. */
  async function rowCounts(url = TEST_DATABASE_URL): Promise<RowCounts> {
    const connection = postgres(url, { max: 1 });
    const counts: RowCounts = {};
    try {
      const tables = await connection<Array<{ schema: string; table: string }>>`
        SELECT schemaname AS schema, tablename AS table FROM pg_tables
        WHERE schemaname IN ('public', 'drizzle') ORDER BY schemaname, tablename`;
      for (const { schema, table } of tables) {
        const [row] = await connection<Array<{ n: number }>>`
          SELECT count(*)::int AS n FROM ${connection(schema)}.${connection(table)}`;
        counts[`${schema}.${table}`] = row!.n;
      }
    } finally {
      await connection.end();
    }
    return counts;
  }

  /** The archive's `assets/` entries copied back to the asset bucket — nothing else. */
  async function copyAssetsBack(archive: Buffer, entries: TarEntry[]): Promise<string[]> {
    const copied: string[] = [];
    for (const entry of entries) {
      if (!entry.name.startsWith("assets/")) continue;
      await storage.put(assetBucket, entry.name, {
        stream: Readable.from([entryBytes(archive, entry)]),
        contentLength: entry.size,
      });
      copied.push(entry.name);
    }
    return copied.sort();
  }

  beforeAll(async () => {
    await resetTables();
    assetBucket = testBucket("restore-assets");
    backupBucket = testBucket("restore-backups");
    const env: Env = envSchema.parse({
      DATABASE_URL: TEST_DATABASE_URL,
      ...s3TestConfig,
      S3_BUCKET: assetBucket,
      BACKUP_S3_BUCKET: backupBucket,
      BACKUP_S3_PREFIX: PREFIX,
      BACKUP_KEEP: 14,
    });
    moduleRef = await Test.createTestingModule({ imports: [AppModule.register(env)] })
      .overrideProvider(DUMP_DATABASE)
      .useValue((url: string) =>
        dumpDatabase(insideContainer(url), { command: containerDumpCommand() }),
      )
      .compile();
    await moduleRef.init();
    storage = moduleRef.get(StorageService);
    backups = moduleRef.get(BackupsService);
    assets = moduleRef.get(AssetsService);
    entities = moduleRef.get(EntitiesService);
    relationships = moduleRef.get(RelationshipsService);
    proposals = moduleRef.get(ProposalsService);
    annotations = moduleRef.get(AnnotationsService);
    review = moduleRef.get(ReviewService);
    auth = moduleRef.get(AuthService);
    client = createS3Client({ ...s3TestConfig!, S3_BUCKET: assetBucket });
    await storage.ensureBucket(assetBucket);
    await storage.ensureBucket(backupBucket);

    // One seam on the real store, for the spec's timing: once armed, the
    // listing of the images waits for `releaseListing` — the dump is
    // taken by then — and says so through `announceListingHeld`.
    const listKeys = storage.listKeys.bind(storage);
    storage.listKeys = async (bucket: string): Promise<string[]> => {
      if (bucket === assetBucket && holdAtListing) {
        holdAtListing = false;
        announceListingHeld();
        await new Promise<void>((resolve) => {
          releaseListing = resolve;
        });
      }
      return listKeys(bucket);
    };
  }, 60_000);

  afterAll(async () => {
    await moduleRef?.close();
    if (client) {
      for (const bucket of [assetBucket, backupBucket]) {
        if (bucket) await emptyBucket(client, bucket);
      }
      client.destroy();
    }
    // The restored database is left as any spec leaves it: emptied.
    await resetTables();
  }, 60_000);

  it("brings back every row and every referenced asset from a scheduled backup, one deleted mid-run included", async () => {
    // --- What the world holds -----------------------------------------------
    const users = moduleRef.get(UsersService);
    const admin = await users.create({
      username: "restore-admin",
      password: PASSWORD,
      displayName: "The Administrator",
      role: "admin",
    });
    const dm = await users.create({
      username: "restore-dm",
      password: PASSWORD,
      displayName: "The DM",
      role: "dm",
    });
    // The harness's token: the proposal and the annotation need a caller.
    const tokenId = crypto.randomUUID();
    await testDb.execute(sql`
      INSERT INTO mcp_tokens (id, account_id, name, token_hash, scope, lifetime_days, expires_at)
      VALUES (${tokenId}, ${dm.id}, 'harness', ${`hash-${tokenId}`}, 'propose', 90, now() + interval '90 days')`);
    const caller = { tokenId, accountId: dm.id, scope: "propose" as const };

    await entities.create(
      { slug: "campaign-the-fall-of-ethoria", type: "campaign", perimeter: "campaign", title: "The Fall of Ethoria" },
      admin.id,
    );
    await entities.create(
      { slug: "chapter-the-road-north", type: "chapter", perimeter: "campaign", title: "The Road North" },
      admin.id,
    );
    await relationships.attachReference("chapter-the-road-north", "campaign", "campaign-the-fall-of-ethoria");

    // --- A first complete run, before the asset exists -----------------------
    const first = await backups.runBackup();
    expect(first.status).toBe("ok");
    expect(first.assetsArchived).toBe(0);
    expect(await keysUnder(backupBucket, layout.scheduled)).toEqual([
      layout.marker("scheduled", backupStamp(new Date(first.at))),
      layout.archive("scheduled", backupStamp(new Date(first.at))),
    ]);

    const bytes = await png(64, 48);
    await assets.upload({
      id: ASSET_ID,
      fileName: "the-ambush.png",
      body: Readable.from([bytes]),
      contentLength: bytes.length,
      userId: dm.id,
    });
    const scene = await entities.create(
      {
        slug: "scene-the-ambush",
        type: "scene",
        perimeter: "campaign",
        title: "The Ambush",
        fields: {
          illustration: `/api/assets/${ASSET_ID}`,
          dm_summary: "The party follows @chapter-the-road-north and is ambushed at dusk.",
        },
      },
      dm.id,
    );
    await relationships.attachReference("scene-the-ambush", "chapter", "chapter-the-road-north");
    const proposal = await proposals.create(
      { slug: "scene-the-ambush", content: { title: "The Ambush at Dusk" }, justification: "Dusk is the hour." },
      caller,
    );
    await review.reject(proposal.id, admin.id);
    const annotation = await annotations.create(
      { slug: "scene-the-ambush", message: "The road runs north, the party walks south." },
      caller,
    );
    await review.resolve(annotation.id, admin.id);

    // --- The second run: the reference goes and the asset is deleted while
    // it is going, after its dump was taken --------------------------------
    const held = new Promise<void>((resolve) => {
      announceListingHeld = resolve;
    });
    holdAtListing = true;
    const run = backups.runBackup();
    await held;
    // The database as the dump has it.
    const dumpedCounts = await rowCounts();
    const dumpedFields = await fieldsOf(scene.id);

    // A referenced asset is not deletable: the reference goes first.
    await expect(assets.delete(ASSET_ID)).rejects.toMatchObject({ name: "AssetInUseError" });
    await entities.update("scene-the-ambush", { fields: { dm_summary: "The party walks south at dusk." } });
    await assets.delete(ASSET_ID);

    releaseListing();
    const outcome = await run;
    expect(outcome.status).toBe("ok");
    // The asset's two objects, in the trash, were archived under their
    // original keys — and stayed in the trash: they postdate the run.
    expect(outcome).toMatchObject({ kind: "scheduled", assetsArchived: 2, trashedDestroyed: 0 });
    expect(await keysUnder(assetBucket, "trash/")).toEqual([
      `trash/assets/${ASSET_ID}/original`,
      `trash/assets/${ASSET_ID}/thumbnail.webp`,
    ]);

    // --- The restore, as the runbook runs it --------------------------------
    const latest = await backups.selectLatestBackup();
    expect(latest).not.toBeNull();
    expect(latest!.key).toBe(layout.archive("scheduled", backupStamp(new Date(outcome.at))));
    const archive = await readObject(backupBucket, latest!.key);
    const entries = readTar(archive);
    expect(entries.map((entry) => entry.name)).toEqual([
      MANIFEST_ENTRY,
      DUMP_ENTRY,
      `assets/${ASSET_ID}/original`,
      `assets/${ASSET_ID}/thumbnail.webp`,
    ]);
    // The manifest: a scheduled backup, on the schema the test database stands on.
    const journal = JSON.parse(
      readFileSync(join(MIGRATIONS_FOLDER, "meta", "_journal.json"), "utf8"),
    ) as { entries: Array<{ tag: string }> };
    expect(JSON.parse(entryBytes(archive, entryNamed(entries, MANIFEST_ENTRY)).toString("utf8"))).toEqual({
      format: 1,
      kind: "scheduled",
      takenAt: outcome.at,
      schema: journal.entries.at(-1)!.tag,
    });

    await recreateDatabase(TEST_DATABASE_URL, databaseOf(TEST_DATABASE_URL));
    await emptyBucket(client, assetBucket);

    const database = databaseOf(TEST_DATABASE_URL);
    const restored = await inPostgresContainer(
      ["pg_restore", "-h", "localhost", "-U", "dm", "-d", database, "--no-owner", "--no-privileges"],
      entryBytes(archive, entryNamed(entries, DUMP_ENTRY)),
    );
    expect(restored.stderr).toBe("");
    expect(restored.code).toBe(0);
    expect(await copyAssetsBack(archive, entries)).toEqual([
      `assets/${ASSET_ID}/original`,
      `assets/${ASSET_ID}/thumbnail.webp`,
    ]);

    // --- Everything is back ---------------------------------------------------
    expect(await rowCounts()).toEqual(dumpedCounts);
    // The record's fields as the dump has them: the reference included.
    expect(await fieldsOf(scene.id)).toEqual(dumpedFields);
    expect(dumpedFields).toMatchObject({ illustration: `/api/assets/${ASSET_ID}` });
    const [reference] = await testDb.execute<{ asset_id: string }>(sql`
      SELECT asset_id FROM asset_references WHERE entity_id = ${scene.id}`);
    expect(reference?.asset_id).toBe(ASSET_ID);

    const [restoredProposal] = await testDb.execute<{ status: string; decided_by: string }>(sql`
      SELECT status, decided_by FROM proposals WHERE id = ${proposal.id}`);
    expect(restoredProposal).toEqual({ status: "rejected", decided_by: admin.id });
    const [restoredAnnotation] = await testDb.execute<{ resolved_by: string; resolved_at: Date | null }>(sql`
      SELECT resolved_by, resolved_at FROM annotations WHERE id = ${annotation.id}`);
    expect(restoredAnnotation?.resolved_by).toBe(admin.id);
    expect(restoredAnnotation?.resolved_at).not.toBeNull();

    // The same accounts sign in with their passwords, with their roles.
    await expect(auth.login("restore-admin", PASSWORD, {})).resolves.toMatchObject({ role: "admin" });
    await expect(auth.login("restore-dm", PASSWORD, {})).resolves.toMatchObject({ role: "dm" });
    await expect(auth.login("restore-dm", "not-the-password", {})).rejects.toMatchObject({ status: 401 });

    // The asset deleted after the dump: its row is back, and the bytes it
    // served are under their original key — served for the restored row.
    expect(sha256(await readObject(assetBucket, `assets/${ASSET_ID}/original`))).toBe(sha256(bytes));
    expect(await keysUnder(assetBucket, "trash/")).toEqual([]);
    const served = await assets.open(ASSET_ID, "original");
    const servedBytes: Buffer[] = [];
    for await (const chunk of served.body) servedBytes.push(chunk as Buffer);
    served.close();
    expect(sha256(Buffer.concat(servedBytes))).toBe(sha256(bytes));
  }, 120_000);

  it("restores a backup on demand the same way, into another database", async () => {
    // The instance as the first test left it: the record, its image, the
    // accounts. A backup on demand, taken now.
    const before = await rowCounts();
    const outcome = await backups.runBackup("manual");
    expect(outcome.status).toBe("ok");
    expect(outcome.assetsArchived).toBe(2);

    const listed = await backups.manualBackups();
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ state: "ready" });
    const stamp = listed[0]!.stamp;
    expect(await keysUnder(backupBucket, layout.manual)).toEqual([
      layout.marker("manual", stamp),
      layout.archive("manual", stamp),
    ]);
    const archive = await readObject(backupBucket, layout.archive("manual", stamp));
    const entries = readTar(archive);
    expect(JSON.parse(entryBytes(archive, entryNamed(entries, MANIFEST_ENTRY)).toString("utf8"))).toMatchObject({
      kind: "manual",
      schema: journalLastTag(),
    });
    expect(entries.filter((entry) => entry.name.startsWith("assets/")).map((entry) => entry.name)).toEqual([
      `assets/${ASSET_ID}/original`,
      `assets/${ASSET_ID}/thumbnail.webp`,
    ]);

    // "Another environment": a scratch database, an emptied bucket.
    const scratch = `dm_restore_manual_${process.pid}`;
    const url = withDatabase(TEST_DATABASE_URL, scratch);
    await recreateDatabase(TEST_DATABASE_URL, scratch);
    await emptyBucket(client, assetBucket);

    const restored = await inPostgresContainer(
      ["pg_restore", "-h", "localhost", "-U", "dm", "-d", scratch, "--no-owner", "--no-privileges"],
      entryBytes(archive, entryNamed(entries, DUMP_ENTRY)),
    );
    expect(restored.code).toBe(0);
    expect(restored.stderr).toBe("");
    expect(await rowCounts(url)).toEqual(before);
    expect(await copyAssetsBack(archive, entries)).toHaveLength(2);
    expect(sha256(await readObject(assetBucket, `assets/${ASSET_ID}/original`))).toBe(
      sha256(entryBytes(archive, entryNamed(entries, `assets/${ASSET_ID}/original`))),
    );

    await dropDatabase(TEST_DATABASE_URL, scratch);
    await backups.deleteBackupOnDemand(stamp);
    expect(await keysUnder(backupBucket, layout.manual)).toEqual([]);
  }, 120_000);

  it("selects the marked backup over an unmarked newer one", async () => {
    // A backup of its own: the test stands alone, an earlier failure of
    // the suite leaves it nothing to select.
    expect((await backups.runBackup()).status).toBe("ok");
    const marked = await backups.selectLatestBackup();
    expect(marked).not.toBeNull();
    const later = backupStamp(new Date(Date.parse("2099-01-01T00:00:00.000Z")));
    const orphan = Buffer.from("TAR-a-run-that-failed-before-its-marker");
    await storage.put(backupBucket, layout.archive("scheduled", later), {
      stream: Readable.from([orphan]),
      contentLength: orphan.length,
    });

    expect(await backups.selectLatestBackup()).toEqual(marked);

    await storage.delete(backupBucket, layout.archive("scheduled", later));
  });
});

function journalLastTag(): string {
  const journal = JSON.parse(
    readFileSync(join(MIGRATIONS_FOLDER, "meta", "_journal.json"), "utf8"),
  ) as { entries: Array<{ tag: string }> };
  return journal.entries.at(-1)!.tag;
}
