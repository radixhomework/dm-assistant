import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { NO_TEST_DATABASE, startTestServers, TEST_DATABASE_URL_VAR } from "./test-databases.js";

/**
 * How the suite picks its servers (test-databases change): the explicit
 * escape hatch, or throwaway containers — and never a default.
 */
// The directory that holds `drizzle/`: the app workspace.
const APP_DIR = join(import.meta.dirname, "..", "..");

describe("startTestServers", () => {
  it("uses the servers the escape hatch names, without starting a container", async () => {
    const env: NodeJS.ProcessEnv = { [TEST_DATABASE_URL_VAR]: "postgres://u:p@db:5432/throwaway" };
    const servers = await startTestServers({ env, projectDir: APP_DIR });
    expect(servers.mode).toBe("external");
    expect(servers.databaseUrl).toBe("postgres://u:p@db:5432/throwaway");
    // No S3 named: the gateway specs skip explicitly.
    expect(servers.s3).toBeNull();
    await servers.stop();
  });

  it("reads the S3 server of the escape hatch when it is named", async () => {
    const env: NodeJS.ProcessEnv = {
      [TEST_DATABASE_URL_VAR]: "postgres://u:p@db:5432/throwaway",
      S3_TEST_ENDPOINT: "http://s3:9000",
      S3_TEST_BUCKET: "a-bucket",
    };
    const servers = await startTestServers({ env, projectDir: APP_DIR });
    expect(servers.s3).toEqual({
      endpoint: "http://s3:9000",
      bucket: "a-bucket",
      accessKey: "minioadmin",
      secretKey: "minioadmin",
      region: "us-east-1",
    });
  });

  it("stops the run, naming the two ways forward, with no daemon and no escape hatch", async () => {
    const env: NodeJS.ProcessEnv = {};
    await expect(
      startTestServers({
        env,
        projectDir: APP_DIR,
        // "No daemon": Testcontainers itself would still find the real
        // one where this spec runs with Docker.
        daemonReachable: async () => false,
      }),
    ).rejects.toThrow(NO_TEST_DATABASE);
  });

  it("publishes the container addresses under the escape hatch's own names", async () => {
    const env: NodeJS.ProcessEnv = { DOCKER_HOST: process.env.DOCKER_HOST };
    const servers = await startTestServers({ env, projectDir: APP_DIR });
    try {
      // Where this spec runs with the escape hatch, the global setup
      // already chose: the result is the same choice again.
      if (servers.mode === "containers") {
        expect(env[TEST_DATABASE_URL_VAR]).toBe(servers.databaseUrl);
        expect(env.S3_TEST_ENDPOINT).toBe(servers.s3?.endpoint);
      } else {
        expect(env[TEST_DATABASE_URL_VAR]).toBe(servers.databaseUrl);
      }
    } finally {
      await servers.stop();
    }
  });
});
