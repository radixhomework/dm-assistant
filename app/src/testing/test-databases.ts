import { existsSync } from "node:fs";
import { join } from "node:path";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { GenericContainer, Wait, type StartedTestContainer } from "testcontainers";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { PG_CONTAINER_VAR } from "./test-postgres.js";

/**
 * The servers the database-backed specs run against (test-databases
 * change).
 *
 * The suite isolates by TRUNCATE, so it must never land on a database
 * that is not throwaway. Two ways, and no default:
 *
 *  - **Containers** — `DM_TEST_DATABASE_URL` unset: Testcontainers
 *    starts a Postgres and a MinIO for the run, applies the migrations,
 *    and removes them after. Nothing to prepare, nothing to hit by
 *    mistake.
 *  - **Escape hatch** — `DM_TEST_DATABASE_URL` set (optionally with
 *    `S3_TEST_ENDPOINT` and its bucket/credentials): those servers are
 *    used as they are.
 *
 * The application's own `DATABASE_URL` is never read here: falling back
 * on it is how a run wipes a database nobody meant to touch.
 *
 * The addresses are published to the spec workers through the
 * environment: the global setup runs in Vitest's main process before
 * the workers load a spec file, so `process.env` there is inherited.
 */

/** Set by the global setup; the only variable the specs read. */
export const TEST_DATABASE_URL_VAR = "DM_TEST_DATABASE_URL";

export const NO_TEST_DATABASE = `No test database.
The suite truncates the database it runs against, so it refuses to pick one on its own.
Either make the Docker daemon reachable (Testcontainers then starts a throwaway Postgres and MinIO — see docs/testing.md),
or set ${TEST_DATABASE_URL_VAR} to a throwaway database you started yourself.`;

export type TestServers = {
  mode: "containers" | "external";
  databaseUrl: string;
  /** Null when no S3 is available: the gateway specs then skip explicitly. */
  s3: { endpoint: string; bucket: string; accessKey: string; secretKey: string; region: string } | null;
  stop(): Promise<void>;
};

/** The images the stack itself runs (docker-compose.yml, -local.yml). */
const POSTGRES_IMAGE = "postgres:19-alpine";
const MINIO_IMAGE =
  "bitnamilegacy/minio@sha256:451fe6858cb770cc9d0e77ba811ce287420f781c7c1b806a386f6896471a349c";

export type TestServersEnv = Readonly<Record<string, string | undefined>>;

/**
 * Starts the servers for a run and returns them, with their addresses
 * written into `env` (the process environment of the caller) and, when
 * containers were started, a `stop` that removes them.
 *
 * `projectDir` is the directory that holds `drizzle/` (the app
 * workspace): the migrations are applied to a container's Postgres, so
 * the specs meet a migrated database exactly as CI's `db:migrate` step
 * used to leave it.
 */
export async function startTestServers(options: {
  env: NodeJS.ProcessEnv;
  projectDir: string;
  /** Overridable by a spec; the default asks Testcontainers. */
  daemonReachable?: () => Promise<boolean>;
}): Promise<TestServers> {
  const external = options.env[TEST_DATABASE_URL_VAR];
  if (external !== undefined && external !== "") {
    return externalServers(options.env);
  }

  if (!(await (options.daemonReachable ?? dockerIsReachable)())) {
    throw new Error(NO_TEST_DATABASE);
  }

  const reuse = options.env.TESTCONTAINERS_REUSE_ENABLE === "true";
  // The two start in parallel: the Postgres takes the longer, and the
  // MinIO is ready before the migrations are.
  const postgresContainer = new PostgreSqlContainer(POSTGRES_IMAGE)
    .withDatabase("dm_assistant")
    .withUsername("dm")
    .withPassword("dm");
  // Opt-in reuse between runs: a fresh database every run is the
  // default — the strongest guarantee.
  if (reuse) postgresContainer.withReuse();
  const [pg, minio] = await Promise.all([
    postgresContainer.start(),
    new GenericContainer(MINIO_IMAGE)
      .withEnvironment({ MINIO_ROOT_USER: "minioadmin", MINIO_ROOT_PASSWORD: "minioadmin" })
      .withExposedPorts(9000)
      .withWaitStrategy(Wait.forHttp("/minio/health/live", 9000))
      .start(),
  ]);

  const databaseUrl = pg.getConnectionUri();
  await applyMigrations(databaseUrl, join(options.projectDir, "drizzle"));

  const s3 = {
    endpoint: `http://${minio.getHost()}:${minio.getMappedPort(9000)}`,
    bucket: "dm-assistant-test",
    accessKey: "minioadmin",
    secretKey: "minioadmin",
    region: "us-east-1",
  };
  publish(options.env, { databaseUrl, s3, pgContainerId: pg.getId() });

  return {
    mode: "containers",
    databaseUrl,
    s3,
    // A reused container survives the run; only a fresh one is removed.
    stop: async () => {
      await stop(minio);
      if (!reuse) await stop(pg);
    },
  };
}

function externalServers(env: TestServersEnv): TestServers {
  const databaseUrl = env[TEST_DATABASE_URL_VAR]!;
  const endpoint = env.S3_TEST_ENDPOINT;
  const s3 =
    endpoint === undefined || endpoint === ""
      ? null
      : {
          endpoint,
          bucket: env.S3_TEST_BUCKET ?? "dm-assistant-test",
          accessKey: env.S3_TEST_ACCESS_KEY ?? "minioadmin",
          secretKey: env.S3_TEST_SECRET_KEY ?? "minioadmin",
          region: "us-east-1",
        };
  return { mode: "external", databaseUrl, s3, stop: async () => undefined };
}

/** The variables the specs read — the same names the escape hatch uses,
 * so a spec never knows which mode it runs in. `pgContainerId` is set in
 * container mode only: there, the specs can run the server's own
 * binaries inside its container (test-postgres.ts). */
function publish(
  env: NodeJS.ProcessEnv,
  servers: { databaseUrl: string; s3: NonNullable<TestServers["s3"]>; pgContainerId?: string },
): void {
  env[TEST_DATABASE_URL_VAR] = servers.databaseUrl;
  env.S3_TEST_ENDPOINT = servers.s3.endpoint;
  env.S3_TEST_BUCKET = servers.s3.bucket;
  env.S3_TEST_ACCESS_KEY = servers.s3.accessKey;
  env.S3_TEST_SECRET_KEY = servers.s3.secretKey;
  if (servers.pgContainerId !== undefined) env[PG_CONTAINER_VAR] = servers.pgContainerId;
}

async function applyMigrations(databaseUrl: string, migrationsFolder: string): Promise<void> {
  if (!existsSync(join(migrationsFolder, "meta", "_journal.json"))) {
    throw new Error(`Migrations folder not found: ${migrationsFolder}`);
  }
  const client = postgres(databaseUrl, { max: 1 });
  try {
    await migrate(drizzle(client), { migrationsFolder });
  } finally {
    await client.end();
  }
}

async function stop(container: StartedTestContainer): Promise<void> {
  await container.stop();
}

/**
 * Whether the Docker daemon answers where this process can reach it.
 * Testcontainers throws its own error when it cannot; this turns it
 * into the suite's message, which names the two ways forward.
 */
async function dockerIsReachable(): Promise<boolean> {
  try {
    const { getContainerRuntimeClient } = await import("testcontainers");
    await getContainerRuntimeClient();
    return true;
  } catch {
    return false;
  }
}
