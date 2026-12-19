## Why

The suite's database specs isolate by `TRUNCATE … CASCADE` on whatever `DATABASE_URL` points at, and the S3 specs need a MinIO whose endpoint `S3_TEST_ENDPOINT` names. Today that means: a Postgres and a MinIO started by hand (CI: service containers; this machine: the `dm-test-pg` and `dm-test-minio` containers), and nothing that stops the suite from running against a database that is not throwaway — which is exactly the mistake made on 2026-12-17. Testcontainers would give every run its own Postgres and MinIO, created by the run and thrown away with it: no database to prepare, no database to hit by mistake, and the S3 specs never skipped for lack of a MinIO.

**This change is a proposal awaiting the DM's decision**: the DM asked whether Testcontainers is viable; the answer below is "yes, with one local condition to settle" (see design.md). No code is written until it is answered.

## What Changes

- **Test databases started by the suite**: a Vitest global setup starts a Postgres and a MinIO through Testcontainers, applies the migrations, and hands their addresses to the specs; a global teardown removes them.
- **CI without service containers**: the GitHub Actions job drops its `postgres` and `minio` services and their `DATABASE_URL` / `S3_TEST_ENDPOINT` variables; Testcontainers uses the runner's Docker.
- **An explicit escape hatch**: setting `DM_TEST_DATABASE_URL` (with or without `S3_TEST_ENDPOINT`) skips Testcontainers and uses those servers instead — for a machine where Node cannot reach the Docker daemon, or to reuse the containers already running.
- **No silent default**: without the escape hatch and without a reachable Docker daemon, the suite stops with an error explaining the two ways forward, instead of falling back on the application's own `DATABASE_URL` default.
- **`docs/`**: a short page on running the tests (the two modes).
- **Out of scope**: changing what the specs assert; parallelising the database specs (they share one database and stay serial); replacing the integration spec's in-process server.

## Capabilities

### New Capabilities

None — tooling only.

### Modified Capabilities

None. The change alters no behaviour of the application: `skip_specs: true` (see `.openspec.yaml`).

## Impact

- `app/vitest.config.ts` — a `globalSetup` file; the `env` the specs read.
- `app/src/testing/` — `test-db.ts` and `test-s3.ts` read the addresses the global setup provides; a `testcontainers.ts` helper.
- `app/package.json`, `package-lock.json` — the `testcontainers` dependency (dev).
- `.github/workflows/ci.yml` — service containers removed.
- `README.md`, `docs/` — how to run the tests.
- `packages/schemas`'s `env.test.ts` and the pure specs are unaffected: they need no database.
- Not touched: `app/src/database/*.spec.ts` (they keep reading the migrated database, now the container's).
