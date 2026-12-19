import type { TestProject } from "vitest/node";
import { startTestServers, type TestServers } from "./src/testing/test-databases.js";

declare module "vitest" {
  interface ProvidedContext {
    testServersMode: TestServers["mode"];
  }
}

/**
 * Global setup of the app's test suite (test-databases change): starts
 * the throwaway servers before any spec file loads, and removes them
 * after the run. Runs in Vitest's main process — the workers it spawns
 * afterwards inherit the environment the setup writes (docs/testing.md).
 */
export default async function setup(project: TestProject): Promise<void> {
  const servers = await startTestServers({ env: process.env, projectDir: import.meta.dirname });
  project.provide("testServersMode", servers.mode);
  console.log(
    servers.mode === "containers"
      ? `Test servers: throwaway Postgres and MinIO started for this run.`
      : `Test servers: the ones DM_TEST_DATABASE_URL names (${servers.s3 ? "with S3" : "no S3: the gateway specs skip"}) — make sure they are throwaway: the suite truncates.`,
  );
  return async () => {
    await servers.stop();
  };
}
