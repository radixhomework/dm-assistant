import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { envSchema } from "@dm/schemas";
import type { Db } from "../database/database.module.js";
import { AssetsService } from "./assets.service.js";
import { FoldersService } from "./folders.service.js";

/**
 * The deployment entry point for the untracked-reference sweep
 * (assets change, task 7.6): a one-off command the operator runs at
 * the R2 deployment — `node dist/assets/sweep.js` — over the same
 * environment the application uses. It verifies every stored record
 * against the tracked references, backfills what a bypass stranded,
 * reports dangling ids as errors, and exits non-zero when the sweep
 * found anything to report.
 */
async function main(): Promise<void> {
  const env = envSchema.parse(process.env);
  const client = postgres(env.DATABASE_URL, { max: 1, connect_timeout: 10 });
  const db = drizzle(client) as Db;
  try {
    // The sweep never touches the storage: a stub stands in for it. The
    // folder service is only the constructor's dependency here — the
    // sweep walks records, never folders.
    const assets = new AssetsService(
      db,
      env,
      {} as never,
      { getMaxUploadMb: () => Promise.resolve(50) } as never,
      new FoldersService(db),
    );
    const result = await assets.sweepUntrackedReferences();
    console.log(
      `Swept ${result.recordsScanned} records: ` +
        `${result.rowsCreated} reference(s) backfilled, ` +
        `${result.dangling.length} dangling reference(s).`,
    );
    for (const { slug, assetId } of result.dangling) {
      console.error(`Dangling: ${slug} -> ${assetId}`);
    }
    if (result.rowsCreated > 0 || result.dangling.length > 0) process.exitCode = 1;
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
