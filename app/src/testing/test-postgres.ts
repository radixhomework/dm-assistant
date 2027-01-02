import { spawn } from "node:child_process";

/**
 * The run's Postgres container, for the specs that need the server's own
 * binaries (backups-and-restore). `pg_dump` must be of the server's major
 * or newer, and the machine running the suite rarely carries it: in
 * container mode the global setup publishes the container's id
 * (docs/testing.md) and the specs run the binaries that sit beside the
 * server. Under the escape hatch, or without a reachable Docker daemon,
 * those specs skip explicitly — never silently pass.
 */
export const PG_CONTAINER_VAR = "DM_TEST_PG_CONTAINER";

/** Null when the database is not a container this process can exec into. */
export const pgContainerId: string | null = process.env[PG_CONTAINER_VAR] || null;

/** The libpq variables `dumpDatabase` sets: forwarded into the container
 * by name, their values following the dump's own environment. */
const FORWARDED = ["PGHOST", "PGPORT", "PGUSER", "PGPASSWORD", "PGDATABASE"];

/** Why the specs on the server's binaries skip, when they do. */
export const NO_PG_CONTAINER =
  "needs the run's Postgres container (container mode: no DM_TEST_DATABASE_URL, Docker reachable)";

/**
 * `pg_dump` of the server's own major, as the command `dumpDatabase`
 * runs: the Docker CLI exec's the container's binary, the connection
 * variables follow in the environment.
 */
export function containerDumpCommand(): string[] {
  if (pgContainerId === null) throw new Error(NO_PG_CONTAINER);
  return [
    "docker",
    "exec",
    "-i",
    ...FORWARDED.map((name) => `-e${name}`),
    pgContainerId,
    "pg_dump",
  ];
}

/**
 * A database address as its own container's `pg_dump` reaches it: the
 * published one carries the host's mapped port, the container listens on
 * its own.
 */
export function insideContainer(databaseUrl: string): string {
  const url = new URL(databaseUrl);
  url.hostname = "localhost";
  url.port = "5432";
  return url.toString();
}

/** A command run inside the Postgres container, its stdin and output carried. */
export function inPostgresContainer(
  args: string[],
  input?: Buffer,
): Promise<{ code: number; stdout: string; stderr: string }> {
  if (pgContainerId === null) return Promise.reject(new Error(NO_PG_CONTAINER));
  return new Promise((resolve, reject) => {
    // The runner's own docker, found on its PATH: a test helper, never shipped.
    const child = spawn("docker", ["exec", "-i", pgContainerId, ...args], { // NOSONAR
      stdio: ["pipe", "pipe", "pipe"],
    });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => err.push(chunk));
    child.on("error", reject);
    child.on("close", (code) =>
      resolve({
        code: code ?? -1,
        stdout: Buffer.concat(out).toString("utf8"),
        stderr: Buffer.concat(err).toString("utf8"),
      }),
    );
    // A large dump goes in under backpressure; the stdin pipe drains it.
    child.stdin.on("error", () => undefined);
    child.stdin.end(input);
  });
}
