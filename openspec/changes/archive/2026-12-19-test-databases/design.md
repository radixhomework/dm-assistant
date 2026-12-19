## Context

- **What the specs assume**: a Postgres reachable at `DATABASE_URL` and already migrated (CI runs `db:migrate` before `test`; locally the developer migrates it by hand); a MinIO at `S3_TEST_ENDPOINT` for the asset-gateway specs, which `describe.skip` without it. Isolation is `resetTables()` — a `TRUNCATE` of every table — so a run destroys the content of the database it targets. `fileParallelism: false` keeps the spec files serial against that one database.
- **Where Docker is, on this machine**: inside WSL. The Node that runs the tests is on Windows, and from there the daemon is unreachable — no named pipe (`//./pipe/docker_engine` absent), no TCP port (2375 and 2376 refused), `DOCKER_HOST` unset. The system Node in WSL is v12; a Node 26 is available there through nvm.
- **In CI**: GitHub Actions `ubuntu-latest` runners have a Docker daemon the job can use; today the job starts `postgres:17-alpine` and the pinned MinIO as service containers instead.

See proposal.md for motivation and scope.

## Goals / Non-Goals

**Goals**
- A run that cannot touch a database it did not create — unless told to, explicitly.
- The S3 specs in every run, with nothing to start by hand.
- CI simpler than today: no service containers to keep in step with the stack's own versions.

**Non-Goals**
- A different isolation model (one database per spec file, transactions per test) — the `resetTables` model works and is not what failed.
- Running the whole toolchain from WSL (a separate decision about where development happens).

## Decisions

1. **Testcontainers is viable — the open point is local, not architectural.** The Node package starts containers through the Docker daemon's API; in CI that is the runner's daemon, nothing to configure. Locally, the daemon must be reachable from the Node that runs the tests. On this machine that is one of:
   - **(a) expose the WSL daemon on TCP** for the Windows host (`DOCKER_HOST=tcp://localhost:2375`, unencrypted on the loopback) — the usual Testcontainers setup on Windows without Docker Desktop;
   - **(b) run the tests from WSL** with its nvm Node 26 — but the checkout sits on `/mnt/d`, where `node_modules` I/O is slow;
   - **(c) the escape hatch below**, keeping the containers already running (`dm-test-pg`, `dm-test-minio`).
   **Decision (DM, 2026-12-18): option (b)** — see "Resolved during implementation".
2. **One global setup, in the Vitest main process.** `globalSetup` starts the two containers, runs the migrations against the Postgres one, and publishes the addresses to the workers through Vitest's `provide` (read by `inject` in the specs) and through `process.env` for the code paths that read the environment (`envSchema.parse(process.env)` in `migrate.ts` and `test-db.ts`). The workers start after it, so the containers exist before the first spec file loads.
3. **Images pinned to the stack's own**: `postgres:19-alpine` and the MinIO image pinned by digest in `docker-compose-local.yml` — CI currently tests against Postgres 17 while the stack runs 19, a drift this removes. (To confirm at apply time: the migration specs that read `information_schema` behave the same on 19 — they already do against the local `dm-test-pg`, which is the 19 image.)
4. **Reuse between runs, opt-in.** Testcontainers' `withReuse()` keeps a container alive across runs when `TESTCONTAINERS_REUSE_ENABLE` is set; a container name is derived per project. Default off (a fresh database every run, the strongest guarantee), on for a developer who runs the suite often — with `resetTables` still isolating the specs from each other, and the migrations applied once per container start.
5. **The escape hatch is a named variable, never a default.** `DM_TEST_DATABASE_URL` set (optionally with `S3_TEST_ENDPOINT` and its bucket/credentials) → no container is started, those servers are used, and `test-db.ts` prints which. Unset → Testcontainers. And `test-db.ts` **stops reading `envSchema`'s `DATABASE_URL` default**: the application's development database must never be a test target by omission. This is the actual fix for the 2026-12-17 mistake, independent of Testcontainers.
6. **A clear failure instead of a skip.** No reachable daemon and no escape hatch → the global setup throws with a message naming the two ways forward. The S3 specs lose their `describe.skip`: with Testcontainers there is always a MinIO; under the escape hatch without `S3_TEST_ENDPOINT` they keep skipping explicitly, as today.

## Risks / Trade-offs

- [First run pulls two images] → Once per machine; CI runners cache poorly, so the job gains a pull of ~150 MB (the same images the service containers pulled before — no net change).
- [Container start adds seconds to a run] → A few seconds for Postgres plus a wait strategy; MinIO in parallel. Reuse removes it for repeated local runs.
- [An unencrypted Docker TCP port on the loopback] (local option a) → Any local process can drive the daemon; it is the documented trade-off of this setup, bound to `localhost`.
- [`provide` + `process.env` is two channels] → `provide` is the supported one for spec code; `process.env` is needed only where production code reads the environment at import time (`migrate.ts`, the env schema). Documented in the helper, in one place.
- [Testcontainers' own assumptions about the daemon (API version, `docker` CLI for some strategies)] → A spike is the first task: a 20-line script that starts a Postgres from this Windows Node with each local option, before anything in the suite moves.

## Migration Plan

All at once in one PR: the global setup, the two helpers, the CI job, the docs. Until it merges, nothing changes for anyone. Rollback: revert — the hand-started containers keep working as before.

## Resolved during implementation (2026-12-18)

- **The local mode is (b): the tests run from WSL**, in the Linux copy of the repository (`~/dm-assistant`, its own `node_modules`, Node 26, the daemon on its socket) that `~/dm-gates.sh` synchronises from the Windows working tree. From the Windows Node, a run stops with the explanatory message — the intended behaviour, not a regression. Consequence to keep in mind: that Linux copy must rebuild `packages/schemas` after a change there (its `dist/` is not synchronised), or the specs run against stale code.
- **Testcontainers 12 has no product modules in its core package**: `PostgreSqlContainer` lives in `@testcontainers/postgresql`; MinIO has a module too (`@testcontainers/minio`), but its own wait strategy did not pass against the stack's pinned image — MinIO starts as a `GenericContainer` with an HTTP wait on `/minio/health/live`, which is ready in under two seconds. Decision 3's "pinned to the stack's own images" holds, and the suite now runs against `postgres:19-alpine` — the stack's — where CI ran 17.
- **The daemon probe is injectable** (`daemonReachable`): Testcontainers finds the real daemon through several strategies, so a spec cannot make it "unreachable" with a bogus `DOCKER_HOST`.
- **Reuse is opt-in** through `TESTCONTAINERS_REUSE_ENABLE`, documented in `docs/testing.md`; a reused Postgres survives the run.

## Open Questions

None.
