## 0. Decision gate

- [x] 0.1 The DM settles the local mode: expose the WSL daemon on TCP, run the tests from WSL, or the escape hatch on the existing containers (design.md, decision 1). Verify: the decision is recorded in design.md before any other task starts.

## 1. Spike

- [x] 1.1 From the Windows Node, start a throwaway Postgres through Testcontainers with the chosen local mode; measure the start time. Verify: a 20-line script outside the suite connects to the container and prints its version; the time is recorded in the PR.
- [x] 1.2 Confirm the migration contract specs pass against `postgres:19-alpine` (the stack's image) as they do against the CI service's 17. Verify: the `app/src/database/*.spec.ts` files are green on the container.

## 2. The suite

- [x] 2.1 Add `testcontainers` (dev dependency) and a Vitest `globalSetup` that starts Postgres and the pinned MinIO, applies the migrations, and provides their addresses (`provide`, plus `process.env` for the code that reads the environment at import). Verify: `npm run test -w app` passes with no `DATABASE_URL` and no hand-started container.
- [x] 2.2 `test-db.ts` and `test-s3.ts` read the provided addresses; the escape hatch `DM_TEST_DATABASE_URL` / `S3_TEST_ENDPOINT` skips the containers and is announced in the output; the application's `DATABASE_URL` default is no longer a test target. Verify: tests cover the three paths (containers, escape hatch, neither → a clear error naming the two ways forward).
- [x] 2.3 Without a reachable daemon and without the escape hatch, the run stops with the explanatory error before any spec file loads. Verify: a test of the global setup's guard.

## 3. CI and documentation

- [x] 3.1 `ci.yml`: remove the `postgres` and `minio` service containers and the `DATABASE_URL` / `S3_TEST_ENDPOINT` job variables; keep the explicit migrate step only if the global setup does not already migrate. Verify: CI green on the PR, with the asset-gateway specs running (not skipped) in the log.
- [x] 3.2 A `docs/testing.md` page: the two modes, the local daemon options, reuse, and the rule that the suite never targets the application's database. Verify: a developer can run the suite from the page alone.
- [x] 3.3 `npm run test`, `npm run lint`, `npm run typecheck` at the root. Verify: all green; CI green on the PR.
