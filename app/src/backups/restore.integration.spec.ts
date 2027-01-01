import { createHash } from "node:crypto";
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
import { entities as entityRows } from "../database/schema.js";
import { EntitiesService } from "../entities/entities.service.js";
import { ProposalsService } from "../proposals/proposals.service.js";
import { RelationshipsService } from "../relationships/relationships.service.js";
import { ReviewService } from "../review/review.service.js";
import { UsersService } from "../users/users.service.js";
import {
  TEST_DATABASE_URL,
  databaseOf,
  recreateDatabase,
  resetTables,
  testDb,
} from "../testing/test-db.js";
import {
  containerDumpCommand,
  inPostgresContainer,
  insideContainer,
  NO_PG_CONTAINER,
  pgContainerId,
} from "../testing/test-postgres.js";
import { emptyBucket, png, s3TestConfig, testBucket } from "../testing/test-s3.js";
import { DUMP_DATABASE, dumpDatabase } from "./dump.js";
import { BackupsService } from "./backups.service.js";
import { BackupLayout, backupStamp } from "./layout.js";

/**
 * The restore round trip (design decision 9), on the real binaries: data
 * and assets written, backed up by a real run, wiped — the database
 * dropped, the asset bucket emptied — and restored from the backup store
 * as the runbook says: the newest marked dump, `pg_restore` into an empty
 * database, the mirror's `assets/` copied back and nothing else. An
 * asset deleted after the dump was taken comes back with the record
 * that references it.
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

  /** Armed by the spec before a run: the mirror step then waits. */
  let holdAtMirror = false;
  let releaseMirror: () => void = () => undefined;
  /** Called once the run's dump is on the store. */
  let announceDumpStored: () => void = () => undefined;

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
  async function rowCounts(): Promise<RowCounts> {
    const connection = postgres(TEST_DATABASE_URL, { max: 1 });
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

  /** The mirror's `assets/` copied back to the asset bucket — nothing else. */
  async function copyMirrorBack(): Promise<number> {
    const mirrored = await storage.listObjects(backupBucket, layout.assets);
    for (const { key } of mirrored) {
      await storage.copy(
        { bucket: backupBucket, key },
        { bucket: assetBucket, key: key.slice(layout.assets.length) },
      );
    }
    return mirrored.length;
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

    // Two seams on the real store, for the spec's timing: once armed, the
    // mirror step waits for `releaseMirror` — after the dump is stored,
    // which `announceDumpStored` says — so the spec writes to the
    // database and the bucket while the run is going.
    const listKeys = storage.listKeys.bind(storage);
    storage.listKeys = async (bucket: string): Promise<string[]> => {
      if (bucket === assetBucket && holdAtMirror) {
        holdAtMirror = false;
        await new Promise<void>((resolve) => {
          releaseMirror = resolve;
        });
      }
      return listKeys(bucket);
    };
    const putStream = storage.putStream.bind(storage);
    storage.putStream = async (bucket: string, key: string, body: Readable) => {
      const taken = await putStream(bucket, key, body);
      if (key.endsWith(".dump")) announceDumpStored();
      return taken;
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

  it("brings back every row and every referenced asset, one deleted mid-run included", async () => {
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

    // --- A first complete run: the mirror does not hold the asset yet -------
    expect((await backups.runBackup()).status).toBe("ok");
    expect(await keysUnder(backupBucket, layout.assets)).toEqual([]);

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
    // it is going, after its dump was stored --------------------------------
    const stored = new Promise<void>((resolve) => {
      announceDumpStored = resolve;
    });
    holdAtMirror = true;
    const run = backups.runBackup();
    await stored;
    // The database as the dump has it.
    const dumpedCounts = await rowCounts();
    const dumpedFields = await fieldsOf(scene.id);

    // A referenced asset is not deletable: the reference goes first.
    await expect(assets.delete(ASSET_ID)).rejects.toMatchObject({ name: "AssetInUseError" });
    await entities.update("scene-the-ambush", { fields: { dm_summary: "The party walks south at dusk." } });
    await assets.delete(ASSET_ID);

    releaseMirror();
    const outcome = await run;
    expect(outcome.status).toBe("ok");
    // The asset's two objects, in the trash, were mirrored under their
    // original keys — and stayed in the trash: they postdate the run.
    expect(outcome).toMatchObject({ assetsCopied: 2, trashedDestroyed: 0 });
    expect(await keysUnder(assetBucket, "trash/")).toEqual([
      `trash/assets/${ASSET_ID}/original`,
      `trash/assets/${ASSET_ID}/thumbnail.webp`,
    ]);
    expect(await keysUnder(backupBucket, layout.assets)).toEqual([
      `${layout.assets}assets/${ASSET_ID}/original`,
      `${layout.assets}assets/${ASSET_ID}/thumbnail.webp`,
    ]);

    // --- The restore, as the runbook runs it --------------------------------
    const latest = await backups.selectLatestBackup();
    expect(latest).not.toBeNull();
    const dump = await readObject(backupBucket, latest!.key);

    await recreateDatabase(TEST_DATABASE_URL, databaseOf(TEST_DATABASE_URL));
    await emptyBucket(client, assetBucket);

    const database = databaseOf(TEST_DATABASE_URL);
    const restored = await inPostgresContainer([
      "pg_restore",
      "-h",
      "localhost",
      "-U",
      "dm",
      "-d",
      database,
      "--no-owner",
      "--no-privileges",
    ], dump);
    expect(restored.stderr).toBe("");
    expect(restored.code).toBe(0);
    expect(await copyMirrorBack()).toBe(2);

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
    // served are under its original key — served for the restored row.
    expect(sha256(await readObject(assetBucket, `assets/${ASSET_ID}/original`))).toBe(sha256(bytes));
    expect(await keysUnder(assetBucket, "trash/")).toEqual([]);
    const served = await assets.open(ASSET_ID, "original");
    const servedBytes: Buffer[] = [];
    for await (const chunk of served.body) servedBytes.push(chunk as Buffer);
    served.close();
    expect(sha256(Buffer.concat(servedBytes))).toBe(sha256(bytes));
  }, 120_000);

  it("refuses an asset under the identifier of a deleted one the mirror holds", async () => {
    // The trash is empty and the identifier has no row: only the mirror
    // remembers the first asset — and a dump would reference the second.
    const dm = await moduleRef.get(UsersService).create({
      username: "reuse-dm",
      password: PASSWORD,
      displayName: "The Reuser",
      role: "dm",
    });
    const id = "0b1f2c3d-4e5f-4a6b-8c7d-9876543210fe";
    const first = await png(24, 16);
    const upload = (bytes: Buffer, fileName: string) =>
      assets.upload({ id, fileName, body: Readable.from([bytes]), contentLength: bytes.length, userId: dm.id });
    await upload(first, "first.png");
    expect((await backups.runBackup()).status).toBe("ok");
    await assets.delete(id);
    // The purge leaves an object trashed in the second the run began: let
    // that second pass, so this run empties the trash and only the mirror
    // remembers the asset.
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    expect((await backups.runBackup()).status).toBe("ok");
    expect(await keysUnder(assetBucket, "trash/")).toEqual([]);

    await expect(upload(await png(48, 32), "second.png")).rejects.toMatchObject({ name: "AssetIdTakenError" });

    // The mirror still holds the first asset's bytes, under the key the
    // second one would have taken.
    expect(sha256(await readObject(backupBucket, `${layout.assets}assets/${id}/original`))).toBe(sha256(first));
    expect(await keysUnder(assetBucket, `assets/${id}/`)).toEqual([]);
  }, 120_000);

  it("selects the marked dump over an unmarked newer one", async () => {
    // A backup of its own: the test stands alone, an earlier failure of
    // the suite leaves it nothing to select.
    expect((await backups.runBackup()).status).toBe("ok");
    const marked = await backups.selectLatestBackup();
    expect(marked).not.toBeNull();
    const orphan = Buffer.from("PGDMP-a-run-that-failed-before-its-marker");
    const later = backupStamp(new Date(Date.parse("2099-01-01T00:00:00.000Z")));
    await storage.put(backupBucket, layout.dump(later), {
      stream: Readable.from([orphan]),
      contentLength: orphan.length,
    });

    expect(await backups.selectLatestBackup()).toEqual(marked);

    await storage.delete(backupBucket, layout.dump(later));
  });
});
