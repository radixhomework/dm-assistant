# Running the tests

The database-backed specs isolate by **truncating every table** before each test. They must therefore never run against a database anyone cares about — and they never pick one on their own.

## How the suite gets its servers

`app`'s test suite starts with a global setup (`app/vitest.global-setup.ts`) that decides where the specs run:

| Mode | When | What happens |
|---|---|---|
| **Containers** | `DM_TEST_DATABASE_URL` is not set | Testcontainers starts a throwaway Postgres (`postgres:19-alpine`) and MinIO (the stack's own images), applies the migrations, and removes both after the run. Nothing to prepare, and the asset-gateway specs always have a MinIO. |
| **Escape hatch** | `DM_TEST_DATABASE_URL` is set | That database is used as it is — **it will be truncated**. Set it only to a throwaway database you started yourself. Add `S3_TEST_ENDPOINT` (with `S3_TEST_BUCKET`, `S3_TEST_ACCESS_KEY`, `S3_TEST_SECRET_KEY`) to also run the gateway specs against your own S3; without it they skip explicitly. |
| **Refusal** | no reachable Docker daemon **and** no escape hatch | The run stops before any spec loads, with an error naming the two ways above. The application's own `DATABASE_URL` is never a test target. |

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:0c61560c6f24d572588afda6c161d7cf6602a389b15a76d82e5387e7d0ad76a9 -->

The variables the specs read (`DM_TEST_DATABASE_URL`, `S3_TEST_ENDPOINT`, …) are written by the global setup into the environment the spec workers inherit: database-backed specs use the same variables in both modes, and container-specific tests run only in container mode.

<!-- /coderabbit-ai-generated:v1 -->

### Specs that run the server's own binaries

The backup specs (`app/src/backups/restore.integration.spec.ts`, `start-on-older-dump.integration.spec.ts`, `backups.controller.integration.spec.ts`, `dump.integration.spec.ts`) archive (`tar-stream`, read back by the test helper `app/src/testing/tar.ts`), dump and restore with `pg_dump` and `pg_restore` — which must be of the server's major or newer, and which the machine running the suite rarely carries. In container mode the global setup also publishes the Postgres container's id as `DM_TEST_PG_CONTAINER`, and those specs run the binaries that sit beside the server, through `docker exec`. They need the Docker CLI on the `PATH` of the test process.

Under the escape hatch, the database is whatever `DM_TEST_DATABASE_URL` names and the suite cannot exec into it: those specs **skip explicitly** — the run prints `Restore round trip: skipped — …` with the reason — rather than pass on nothing. To exercise them, run once without `DM_TEST_DATABASE_URL`.

Containers need the **Docker daemon to be reachable from the Node that runs the tests** — Testcontainers drives it through its API.

## Running the tests

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:67fe1e97a28298147a137b642d91dc4c58b76040e1c3e25600bd411b72e7d445 -->

Build the shared schemas, the backend and the frontend before running either suite below. The tests load the compiled schemas, the cold-start spec launches `app/dist/main.js` as a separate process, and the specs on the offline shell (`app-web/src/pwa.output.test.ts`, the cold-start spec's entry files) read the frontend build `app-web/dist`. Rebuild after changes to any of the three workspaces so the tests use the current code.

```bash
npm run build -w packages/schemas
npm run build -w app-web
npm run build -w app
npm run test              # the whole repository
# Or run only the backend tests:
npm run test -w app
```

<!-- /coderabbit-ai-generated:v1 -->

**Without Docker on the test machine** — for instance Node on one side and the daemon on the other — use the escape hatch on throwaway containers you start by hand:

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:1ebdeaf722fa8bae3da0131c316d457d5d0fcedfe62cba49fa79195706cc6b28 -->

```bash
docker run -d --name dm-test-pg -p 55432:5432 -e POSTGRES_USER=dm -e POSTGRES_PASSWORD=dm -e POSTGRES_DB=dm_assistant postgres:19-alpine
npm run build -w packages/schemas
npm run build -w app-web
npm run build -w app
DATABASE_URL=postgres://dm:dm@localhost:55432/dm_assistant npm run db:migrate -w app   # once
DM_TEST_DATABASE_URL=postgres://dm:dm@localhost:55432/dm_assistant npm run test
```

<!-- /coderabbit-ai-generated:v1 -->

## Reuse between runs

By default every run gets fresh containers: the strongest guarantee. For repeated local runs, Testcontainers can keep them alive across runs:

```bash
TESTCONTAINERS_REUSE_ENABLE=true npm run test -w app
```

The specs still isolate from each other by truncation, and the migrations apply once per container. The first run without the variable starts fresh containers again.

## CI

The GitHub Actions job declares no service container and no `DATABASE_URL`: the suite starts its Postgres and MinIO on the runner's Docker, and the migration step is the global setup's.

## One rule

The suite truncates. If a run touches a database, that database was created for the run, or someone named it explicitly knowing that.
