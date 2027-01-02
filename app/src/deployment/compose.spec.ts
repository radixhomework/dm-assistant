import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

/**
 * The compose files are a contract (project-skeleton spec): the
 * deployment stack requires SESSION_SECRET and COOKIE_SECURE, the local
 * override defaults them. Resolving the stack — `docker compose config`
 * — is the cheapest proof. The spec skips explicitly, never silently
 * passes, where the Docker CLI is absent.
 */
const docker = spawnSync("docker", ["compose", "version"], { encoding: "utf8" });
const composeSuite = docker.error === undefined && docker.status === 0 ? describe : describe.skip;

// app/src/deployment → the repository root, where the compose files are.
const ROOT = join(import.meta.dirname, "..", "..", "..");
const DEPLOYMENT = ["-f", "docker-compose.yml"];
const LOCAL = ["-f", "docker-compose.yml", "-f", "docker-compose-local.yml"];
const BASE = {
  PG_USERNAME: "dm",
  PG_PASSWORD: "dm",
  PG_DB: "dm_assistant",
  S3_ENDPOINT: "http://minio:9000",
  S3_REGION: "us-east-1",
  S3_BUCKET: "dm-assistant",
  S3_ACCESS_KEY: "minioadmin",
  S3_SECRET_KEY: "minioadmin",
};

let envDir: string;
let envFile: string;
afterAll(() => {
  if (envDir) rmSync(envDir, { recursive: true, force: true });
});

/** Resolves the stack with exactly `vars` on top of the base — an empty
 * env file keeps the developer's own `.env` out of the resolution, and
 * the backup variables are dropped like the session ones, so a shell
 * that sets them does not leak into a spec about an unset one. */
function resolve(files: string[], vars: Record<string, string>) {
  const env = { ...process.env };
  for (const name of ["SESSION_SECRET", "COOKIE_SECURE", ...BACKUP_VARIABLES]) {
    delete env[name];
  }
  return spawnSync(
    "docker",
    ["compose", ...files, `--env-file`, envFile, "config"],
    { cwd: ROOT, encoding: "utf8", env: { ...env, ...BASE, ...vars } },
  );
}

/** The backup variables, and the application's default for each. */
const BACKUP_VARIABLES = [
  "BACKUP_S3_BUCKET",
  "BACKUP_CRON",
  "BACKUP_KEEP",
  "BACKUP_S3_PREFIX",
] as const;

/** The lines of the resolved stack that set one variable of the app. */
function variableLines(output: string, name: string): string[] {
  return output.split("\n").filter((line) => line.trimStart().startsWith(`${name}:`));
}

composeSuite("compose files", () => {
  envDir = mkdtempSync(join(tmpdir(), "dm-compose-"));
  envFile = join(envDir, "empty");
  writeFileSync(envFile, "");

  // Compose interpolates the deployment file before it merges an
  // override, so a "required" variable there would break the local stack
  // too: the deployment file passes the two values as they come, and the
  // application refuses to start on an empty one (env.test.ts pins that
  // refusal).
  it("hands the application empty values when a deployment sets neither", () => {
    const result = resolve(DEPLOYMENT, {});
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(/SESSION_SECRET: ""/);
    expect(result.stdout).toMatch(/COOKIE_SECURE: ""/);
    // And never the development secret on its own.
    expect(result.stdout).not.toContain("dev-only-session-secret");
  });

  it("passes both to the application container when a deployment sets them", () => {
    const result = resolve(DEPLOYMENT, {
      SESSION_SECRET: "a-deployment-secret",
      COOKIE_SECURE: "true",
    });
    expect(result.status).toBe(0);
    const app = result.stdout.split("\n");
    expect(app.some((line) => line.includes("SESSION_SECRET: a-deployment-secret"))).toBe(true);
    expect(app.some((line) => line.includes("COOKIE_SECURE: \"true\""))).toBe(true);
    // The development secret is nowhere in a resolved deployment.
    expect(result.stdout).not.toContain("dev-only-session-secret");
  });

  it("starts the local stack from the example file, with the development defaults", () => {
    const result = resolve(LOCAL, {});
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("SESSION_SECRET: dev-only-session-secret");
    expect(result.stdout).toMatch(/COOKIE_SECURE: "false"/);
  });

  // The backup variables (project-skeleton spec): the bucket as the
  // environment sets it, the other three defaulted as the application
  // defaults them.
  it("passes the four backup variables to the application as the environment sets them", () => {
    const result = resolve(DEPLOYMENT, {
      BACKUP_S3_BUCKET: "my-backups",
      BACKUP_KEEP: "0",
      BACKUP_CRON: "15 4 * * *",
      BACKUP_S3_PREFIX: "old-world",
    });
    expect(result.status).toBe(0);
    // A "keep everything" retention reaches the container as 0, not as
    // the compose default.
    expect(variableLines(result.stdout, "BACKUP_S3_BUCKET")).toEqual([
      "      BACKUP_S3_BUCKET: my-backups",
    ]);
    expect(variableLines(result.stdout, "BACKUP_KEEP")).toEqual(['      BACKUP_KEEP: "0"']);
    expect(variableLines(result.stdout, "BACKUP_CRON")).toEqual(["      BACKUP_CRON: 15 4 * * *"]);
    expect(variableLines(result.stdout, "BACKUP_S3_PREFIX")).toEqual([
      "      BACKUP_S3_PREFIX: old-world",
    ]);
  });

  it("reads an unset backup bucket as empty — backups off — and defaults the other three", () => {
    const result = resolve(DEPLOYMENT, {});
    expect(result.status).toBe(0);
    expect(variableLines(result.stdout, "BACKUP_S3_BUCKET")).toEqual(['      BACKUP_S3_BUCKET: ""']);
    expect(variableLines(result.stdout, "BACKUP_KEEP")).toEqual(['      BACKUP_KEEP: "14"']);
    expect(variableLines(result.stdout, "BACKUP_CRON")).toEqual(["      BACKUP_CRON: 0 3 * * *"]);
    expect(variableLines(result.stdout, "BACKUP_S3_PREFIX")).toEqual([
      "      BACKUP_S3_PREFIX: dm-assistant",
    ]);
  });

  it("defaults the local stack's backup bucket, so the local stack backs up", () => {
    const result = resolve(LOCAL, {});
    expect(result.status).toBe(0);
    expect(variableLines(result.stdout, "BACKUP_S3_BUCKET")).toEqual([
      "      BACKUP_S3_BUCKET: dm-assistant-backups",
    ]);
  });

  it("lets a local stack name another backup bucket", () => {
    const result = resolve(LOCAL, { BACKUP_S3_BUCKET: "scratch" });
    expect(result.status).toBe(0);
    expect(variableLines(result.stdout, "BACKUP_S3_BUCKET")).toEqual([
      "      BACKUP_S3_BUCKET: scratch",
    ]);
  });
});
