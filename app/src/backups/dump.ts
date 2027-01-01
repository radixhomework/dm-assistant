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
 * The connection options libpq names otherwise than the URL does. The
 * application's driver reads each under the URL's name and sends libpq's
 * own; uppercased as it is, pg_dump would ignore every one of them.
 */
const LIBPQ_NAMES: Readonly<Record<string, string>> = {
  ssl: "PGSSLMODE",
  application_name: "PGAPPNAME",
  target_session_attrs: "PGTARGETSESSIONATTRS",
  channel_binding: "PGCHANNELBINDING",
  sslnegotiation: "PGSSLNEGOTIATION",
};

/**
 * The options that configure the application's driver alone: its pool,
 * its timeouts, its statements. They say nothing of the server, and
 * libpq has no variable for them — pg_dump gets none.
 */
const DRIVER_ONLY_OPTIONS: ReadonlySet<string> = new Set([
  "max",
  "min",
  "idle_timeout",
  "queue_timeout",
  "query_timeout",
  "cancel_timeout",
  "max_lifetime",
  "max_pipeline",
  "scheduler",
  "backoff",
  "keep_alive",
  "prepare",
  "debug",
  "fetch_types",
  "infer",
  "publications",
  "slot",
]);

/**
 * One host of the list, as the driver reads it: `host`, `host:port`,
 * `[ipv6]` or `[ipv6]:port`. The port is null where the list leaves it
 * to libpq's default.
 */
function splitHost(address: string): [string, string | null] {
  if (address.startsWith("[")) {
    const close = address.indexOf("]");
    const after = address.slice(close + 1);
    return [decode(address.slice(1, close)), after.startsWith(":") ? portOf(after.slice(1)) : null];
  }
  const colon = address.indexOf(":");
  if (colon === -1) return [decode(address), null];
  return [decode(address.slice(0, colon)), portOf(address.slice(colon + 1))];
}

function portOf(port: string): string | null {
  return port === "" ? null : port;
}

/** A `[host], [host]:port` or `[host]:port` list, as the driver reads it. */
function splitHosts(addresses: string): Array<[string, string | null]> {
  return addresses.split(",").filter(Boolean).map(splitHost);
}

/** The driver's decoding: percent-decoded, or kept as written when malformed. */
function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** The driver's `ssl` as the mode libpq knows it. */
function sslMode(value: string): string {
  if (value === "true" || value === "1") return "require";
  if (value === "false" || value === "0" || value === "disable") return "disable";
  return value;
}

/** `PGHOST` and `PGPORT` of a host list; a URL without a host means localhost. */
function hostVariables(targets: ReadonlyArray<readonly [string, string | null]>): NodeJS.ProcessEnv {
  const variables: NodeJS.ProcessEnv = {
    // libpq alone would look for a Unix socket; the driver goes over TCP.
    PGHOST: targets.map(([host]) => host).join(",") || "localhost",
  };
  // Empty positions use libpq's default port, even in a mixed list.
  if (targets.some(([, port]) => port !== null)) {
    variables.PGPORT = targets.map(([, port]) => port ?? "").join(",");
  }
  return variables;
}

/** The URL's connection options as libpq's variables. */
function optionVariables(searchParams: URLSearchParams): NodeJS.ProcessEnv {
  const variables: NodeJS.ProcessEnv = {};
  for (const [name, value] of searchParams) {
    if (DRIVER_ONLY_OPTIONS.has(name)) continue;
    variables[LIBPQ_NAMES[name] ?? `PG${name.toUpperCase()}`] =
      name === "ssl" ? sslMode(value) : value;
  }
  // The driver's sslmode wins over its ssl alias, whatever their order.
  if (searchParams.has("sslmode")) variables.PGSSLMODE = searchParams.get("sslmode")!;
  return variables;
}

/**
 * The environment of the dump's process: the caller's, without any libpq
 * variable it may carry, plus the connection parsed from `DATABASE_URL`.
 * The password travels here — never on the command line, where `ps`
 * would show it.
 *
 * The URL is cut as the application's driver cuts it, so that pg_dump
 * connects where the application does: the authority ends at the first
 * `/` or `?` — a password may hold a `#` — and without a host the driver
 * goes to localhost over TCP, where libpq alone would look for a socket.
 */
export function connectionEnvironment(
  databaseUrl: string,
  base: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const scheme = databaseUrl.indexOf("://");
  if (scheme === -1) throw new TypeError("Invalid database URL");
  const rest = databaseUrl.slice(scheme + 3);
  const end = rest.search(/[/?]/);
  const authority = end === -1 ? rest : rest.slice(0, end);
  const at = authority.lastIndexOf("@");
  const userinfo = at === -1 ? "" : authority.slice(0, at);
  const colon = userinfo.indexOf(":");
  const tail = new URL("postgres://x" + (end === -1 ? "" : rest.slice(end)));

  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(base)) {
    if (value !== undefined && !CONNECTION_VARIABLES.test(name)) env[name] = value;
  }
  Object.assign(env, hostVariables(splitHosts(authority.slice(at + 1))));
  const user = colon === -1 ? userinfo : userinfo.slice(0, colon);
  if (user !== "") env.PGUSER = decode(user);
  if (colon !== -1 && userinfo.slice(colon + 1) !== "") env.PGPASSWORD = decode(userinfo.slice(colon + 1));
  const database = tail.pathname.slice(1);
  if (database !== "") env.PGDATABASE = decode(database);
  Object.assign(env, optionVariables(tail.searchParams));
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
