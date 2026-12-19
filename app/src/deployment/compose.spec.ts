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
 * env file keeps the developer's own `.env` out of the resolution. */
function resolve(files: string[], vars: Record<string, string>) {
  const env = { ...process.env };
  delete env.SESSION_SECRET;
  delete env.COOKIE_SECURE;
  return spawnSync(
    "docker",
    ["compose", ...files, `--env-file`, envFile, "config"],
    { cwd: ROOT, encoding: "utf8", env: { ...env, ...BASE, ...vars } },
  );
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
});
