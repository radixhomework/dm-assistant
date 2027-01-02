import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { connectionEnvironment, DumpFailedError, dumpDatabase } from "./dump.js";

/**
 * The dump pipeline on a stand-in for pg_dump — a Node script — so the
 * contract (the connection in the environment, the exit status deciding
 * the stream's end) is checked on any machine. The real binary against
 * the real server is dump.integration.spec.ts.
 */
const URL = "postgres://dm:s%3Acret@db.internal:5432/dm_assistant?sslmode=require";

const standInDir = mkdtempSync(join(tmpdir(), "dm-dump-stand-in-"));
afterAll(() => {
  rmSync(standInDir, { recursive: true, force: true });
});

/**
 * The command of a stand-in: a script file, so that the argument the
 * pipeline appends reaches the script's argv and not Node's own options.
 */
function standIn(source: string): string[] {
  const file = join(standInDir, `${crypto.randomUUID()}.cjs`);
  writeFileSync(file, source);
  return [process.execPath, file];
}

/** The script prints its argv and its PG* environment as JSON. */
const REPORTER = standIn(
  "console.log(JSON.stringify({ argv: process.argv.slice(2), pg: Object.fromEntries(Object.entries(process.env).filter(([name]) => name.startsWith('PG'))) }))",
);

/** Everything the stream delivered, or the error it rejected with. */
async function collect(stream: NodeJS.ReadableStream): Promise<{ bytes: Buffer; error?: DumpFailedError }> {
  const chunks: Buffer[] = [];
  try {
    for await (const chunk of stream) chunks.push(chunk as Buffer);
    return { bytes: Buffer.concat(chunks) };
  } catch (error) {
    return { bytes: Buffer.concat(chunks), error: error as DumpFailedError };
  }
}

describe("connectionEnvironment", () => {
  it("parses the connection out of DATABASE_URL into libpq's variables", () => {
    const env = connectionEnvironment(URL, { PATH: "/usr/bin" });
    expect(env).toMatchObject({
      PATH: "/usr/bin",
      PGHOST: "db.internal",
      PGPORT: "5432",
      PGUSER: "dm",
      PGPASSWORD: "s:cret",
      PGDATABASE: "dm_assistant",
      PGSSLMODE: "require",
    });
  });

  it("keeps the caller's environment but none of its connection variables", () => {
    // A PG* variable of the parent would silently redirect the dump.
    const env = connectionEnvironment("postgres://u:p@h/db", {
      HOME: "/root",
      PGHOST: "elsewhere",
      PGSERVICE: "other-world",
      PGPASSWORD: "not-the-one",
    });
    expect(env).toEqual({ HOME: "/root", PGHOST: "h", PGUSER: "u", PGPASSWORD: "p", PGDATABASE: "db" });
  });

  it.each(["+", "%2B"])("preserves plus signs written as %s", (plus) => {
    expect(connectionEnvironment(`postgres://u${plus}r:a${plus}b@h/db${plus}name`, {})).toMatchObject({
      PGUSER: "u+r",
      PGPASSWORD: "a+b",
      PGDATABASE: "db+name",
    });
  });

  it("keeps each host paired with its port in a multi-host URL", () => {
    expect(
      connectionEnvironment("postgres://u:p@primary:5433,secondary,[::1]:5434/db?sslmode=require", {}),
    ).toEqual({
      PGHOST: "primary,secondary,::1",
      PGPORT: "5433,,5434",
      PGUSER: "u",
      PGPASSWORD: "p",
      PGDATABASE: "db",
      PGSSLMODE: "require",
    });
  });

  it("sets only what the URL carries", () => {
    expect(connectionEnvironment("postgres://h", {})).toEqual({ PGHOST: "h" });
    expect(connectionEnvironment("postgresql://[::1]:5433/x", {})).toEqual({
      PGHOST: "::1",
      PGPORT: "5433",
      PGDATABASE: "x",
    });
  });

  it.each([
    // The authority ends at `/` or `?`, as for the driver: a `#` is the password's.
    ["postgres://dm:a#b@db/dm_assistant", "a#b"],
    ["postgres://dm:p%23w@db/dm_assistant", "p#w"],
    ["postgres://dm:a%3Fb@db/dm_assistant", "a?b"],
  ])("reads the password of %s as the application's driver does", (url, password) => {
    expect(connectionEnvironment(url, {})).toMatchObject({
      PGUSER: "dm",
      PGPASSWORD: password,
      PGHOST: "db",
      PGDATABASE: "dm_assistant",
    });
  });

  it("goes to localhost over TCP when the URL names no host, as the driver does", () => {
    // libpq alone would look for a Unix socket there.
    expect(connectionEnvironment("postgres:///dm_assistant", {})).toEqual({
      PGHOST: "localhost",
      PGDATABASE: "dm_assistant",
    });
    expect(connectionEnvironment("postgres://", {})).toEqual({ PGHOST: "localhost" });
  });

  it("names the options as libpq does, and keeps the driver's own to itself", () => {
    const env = connectionEnvironment(
      "postgres://h/db?application_name=dm-assistant&target_session_attrs=read-write" +
        "&channel_binding=require&ssl=true&search_path=app&sslmode=disable" +
        "&fetch_types=false&prepare=false&max=3",
      {},
    );
    expect(env).toMatchObject({
      PGAPPNAME: "dm-assistant",
      PGTARGETSESSIONATTRS: "read-write",
      PGCHANNELBINDING: "require",
      // `ssl` is the driver's alias of sslmode: the explicit one wins.
      PGSSLMODE: "disable",
      PGSEARCH_PATH: "app",
    });
    // The driver's pool and statement options are not the server's.
    expect(Object.keys(env).filter((name) => /PGFETCH|PGPREPARE|PGMAX/.test(name))).toEqual([]);
    expect(connectionEnvironment("postgres://h/db?ssl=true", {}).PGSSLMODE).toBe("require");
    expect(connectionEnvironment("postgres://h/db?ssl=false", {}).PGSSLMODE).toBe("disable");
    // The driver's sslmode wins over its ssl alias, whatever their order.
    expect(connectionEnvironment("postgres://h/db?sslmode=verify-full&ssl=false", {}).PGSSLMODE).toBe(
      "verify-full",
    );
  });

  it("names the negotiation option as libpq does", () => {
    expect(connectionEnvironment("postgres://h/db?sslnegotiation=direct", {})).toMatchObject({
      PGSSLNEGOTIATION: "direct",
    });
  });
});

describe("dumpDatabase", () => {
  it("spawns the command with --format=custom and the connection in its environment", async () => {
    const { bytes, error } = await collect(dumpDatabase(URL, { command: REPORTER }));
    expect(error).toBeUndefined();
    const report = JSON.parse(bytes.toString("utf8"));
    expect(report.argv).toEqual(["--format=custom"]);
    // The password is in the environment — never on the command line.
    expect(report.pg.PGPASSWORD).toBe("s:cret");
    expect(report.argv.join(" ")).not.toContain("s:cret");
  });

  it("rejects with the stderr in the error when the command exits non-zero", async () => {
    const failing = standIn(
      "process.stdout.write('partial bytes'); process.stderr.write('pg_dump: error: connection to server lost'); process.exit(3)",
    );
    const { bytes, error } = await collect(dumpDatabase(URL, { command: failing }));
    expect(error).toBeInstanceOf(DumpFailedError);
    expect(error?.exitCode).toBe(3);
    expect(error?.stderr).toBe("pg_dump: error: connection to server lost");
    expect(error?.message).toContain("pg_dump: error: connection to server lost");
    // The bytes before the failure arrived; the stream never ended as a dump.
    expect(bytes.toString()).toBe("partial bytes");
  });

  it("names a command the PATH does not carry", async () => {
    const { error } = await collect(
      dumpDatabase(URL, { command: ["pg_dump-nowhere-on-the-path"] }),
    );
    expect(error).toBeInstanceOf(DumpFailedError);
    expect(error?.message).toContain("pg_dump-nowhere-on-the-path");
    expect(error?.message).toMatch(/not found/);
  });

  it("delivers an early failure to a consumer that reads later, and crashes nothing before", async () => {
    // The upload's reader attaches a few requests after the dump starts;
    // a pg_dump that cannot run must still refuse the stream — an empty
    // one would pass for an empty database.
    const stream = dumpDatabase(URL, { command: ["pg_dump-nowhere-on-the-path"] });
    await new Promise((resolve) => setTimeout(resolve, 300));
    const { bytes, error } = await collect(stream);
    expect(error).toBeInstanceOf(DumpFailedError);
    expect(bytes.length).toBe(0);
  });

  it("starts pg_dump with the first read, not before", async () => {
    const stamp = join(standInDir, `${crypto.randomUUID()}.started`);
    const marker = standIn(`require("node:fs").writeFileSync(${JSON.stringify(stamp)}, ""); process.stdout.write("x")`);
    const stream = dumpDatabase(URL, { command: marker });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(existsSync(stamp)).toBe(false);
    expect((await collect(stream)).bytes.toString()).toBe("x");
    expect(existsSync(stamp)).toBe(true);
  });

  it("kills the child when its consumer stops reading", async () => {
    // The stand-in announces its pid and never finishes on its own.
    const marker = standIn(
      "process.stdout.write(String(process.pid)); setInterval(() => {}, 1000)",
    );
    const stream = dumpDatabase(URL, { command: marker });
    const pid = await new Promise<number>((resolve, reject) => {
      stream.once("data", (chunk: Buffer) => resolve(Number(chunk.toString())));
      stream.once("error", reject);
    });
    stream.destroy();
    const deadline = Date.now() + 5000;
    // zlib: the stand-in is gone once its pid answers no signal.
    while (isAlive(pid) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(isAlive(pid)).toBe(false);
  });
});

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}
