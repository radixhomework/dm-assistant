import { spawn, type ChildProcess, type ChildProcessByStdio } from "node:child_process";
import { Readable } from "node:stream";

/** `pg_dump`, from the image's PATH (docs/backup-restore.md). */
export const PG_DUMP = "pg_dump";

export type DumpOptions = {
  /**
   * The command in place of `pg_dump`. The specs substitute the database
   * container's own binary: pg_dump must be of the server's major or
   * newer, and the machine running the suite rarely carries it.
   */
  command?: string[];
};

/** A dump that did not complete: `stderr` is pg_dump's own account. */
export class DumpFailedError extends Error {
  constructor(
    command: string,
    readonly exitCode: number | null,
    readonly stderr: string,
    cause?: unknown,
  ) {
    super(
      `${command} did not produce a dump (exit ${exitCode ?? "signal"})` +
        (stderr === "" ? "" : `: ${stderr.trim()}`),
      { cause },
    );
    this.name = "DumpFailedError";
  }
}

/** libpq reads its connection from `PG*` variables. */
const CONNECTION_VARIABLES = /^PG[A-Z0-9_]+$/;

/**
 * The environment of the dump's process: the caller's, without any libpq
 * variable it may carry, plus the connection parsed from `DATABASE_URL`.
 * The password travels here — never on the command line, where `ps`
 * would show it.
 */
export function connectionEnvironment(
  databaseUrl: string,
  base: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  // Parse the credentials and tail separately: URL only accepts one host.
  const authority = /^([a-z][a-z\d+.-]*:\/\/)([^/?#]*)/i.exec(databaseUrl);
  if (authority === null) throw new TypeError("Invalid database URL");
  const [, scheme, addresses = ""] = authority;
  const hostStart = addresses.lastIndexOf("@") + 1;
  const url = new URL(
    `${scheme}${addresses.slice(0, hostStart)}localhost${databaseUrl.slice(authority[0].length)}`,
  );
  const hosts = addresses.slice(hostStart).split(",").filter(Boolean).map(
    (address) => new URL(`${scheme}${address}`),
  );
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(base)) {
    if (value !== undefined && !CONNECTION_VARIABLES.test(name)) env[name] = value;
  }
  const decode = decodeURIComponent;
  // URL keeps IPv6 hosts bracketed; libpq wants the bare addresses.
  if (hosts.some((host) => host.hostname !== "")) {
    env.PGHOST = hosts.map((host) => decode(host.hostname.replace(/^\[|\]$/g, ""))).join(",");
  }
  // Empty positions use libpq's default port, even in a mixed list.
  if (hosts.some((host) => host.port !== "")) {
    env.PGPORT = hosts.map((host) => host.port).join(",");
  }
  if (url.username !== "") env.PGUSER = decode(url.username);
  if (url.password !== "") env.PGPASSWORD = decode(url.password);
  const database = url.pathname.slice(1);
  if (database !== "") env.PGDATABASE = decode(database);
  for (const [name, value] of url.searchParams) env[`PG${name.toUpperCase()}`] = value;
  return env;
}

/** pg_dump's errors are a few lines; the cap only bounds a runaway. */
const STDERR_CAP = 64 * 1024;

/** Ends a pg_dump still running: nothing to do once it has exited. */
function killIfRunning(child: ChildProcess): void {
  if (child.exitCode === null && child.signalCode === null) child.kill();
}

/**
 * The dump as a byte stream (design decisions 1 and 2). pg_dump starts
 * with the first read and ends with the stream, so a dump nobody reads
 * never runs and one whose reader leaves does not linger. Its stdout
 * flows through under its own backpressure — nothing is spooled.
 *
 * The stream ends only once pg_dump has exited with status 0: a dump cut
 * short delivered its bytes, and refuses here rather than pass for a
 * complete one.
 */
class DumpStream extends Readable {
  /** Typed by its pipes: stdout and stderr exist, stdin does not. */
  private child: ChildProcessByStdio<null, Readable, Readable> | undefined;
  private stderr = "";

  constructor(
    private readonly command: string[],
    private readonly env: NodeJS.ProcessEnv,
  ) {
    super();
  }

  /** A pull. The first one starts the dump; a later one resumes it. */
  override _read(): void {
    if (this.child !== undefined) {
      this.child.stdout.resume();
      return;
    }
    const [program = PG_DUMP, ...args] = this.command;
    const child = spawn(program, [...args, "--format=custom"], {
      env: this.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    this.child = child;
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      if (this.stderr.length < STDERR_CAP) {
        this.stderr += chunk.slice(0, STDERR_CAP - this.stderr.length);
      }
    });

    // Resolved once, by the exit or by a spawn that failed altogether —
    // that failure emits `error`, which must be heard or it throws.
    const exited = new Promise<{ code: number | null; spawnError?: NodeJS.ErrnoException }>(
      (resolve) => {
        child.on("error", (spawnError) => resolve({ code: null, spawnError }));
        child.on("close", (code) => resolve({ code }));
      },
    );

    child.stdout.on("data", (chunk: Buffer) => {
      // The reader is behind: pg_dump waits on a full pipe, as it would.
      if (!this.push(chunk)) child.stdout.pause();
    });

    // Once, whichever of the two comes last — the bytes or the child.
    let settled = false;
    const settle = async (): Promise<void> => {
      if (settled) return;
      settled = true;
      const outcome = await exited;
      if (outcome.spawnError !== undefined) {
        const absent = outcome.spawnError.code === "ENOENT";
        this.destroy(
          new DumpFailedError(
            this.command.join(" "),
            null,
            absent ? "not found on the PATH" : outcome.spawnError.message,
            outcome.spawnError,
          ),
        );
      } else if (outcome.code !== 0) {
        this.destroy(new DumpFailedError(this.command.join(" "), outcome.code, this.stderr));
      } else {
        this.push(null);
      }
    };
    child.stdout.on("end", () => void settle());
    child.stdout.on("close", () => void settle());
  }

  /** The stream is over — read to the end, or abandoned: pg_dump ends. */
  override _destroy(error: Error | null, callback: (error: Error | null) => void): void {
    if (this.child !== undefined) killIfRunning(this.child);
    callback(error);
  }
}

/** A custom-format dump of the database, as a stream. */
export function dumpDatabase(databaseUrl: string, options: DumpOptions = {}): Readable {
  return new DumpStream(options.command ?? [PG_DUMP], connectionEnvironment(databaseUrl));
}

/** Injection token of the dump: the real one, unless a spec provides its own. */
export const DUMP_DATABASE = "APP_DUMP_DATABASE";

export type DumpFn = (databaseUrl: string) => Readable;
