Implementation rounds — one branch, `fix/migrate-at-startup`, opened as a PR: **R1** = groups 1–4, merged at its end.

## 1. Startup migration

- [x] 1.1 `app/src/database/migrate.ts`: export `runMigrations(env)` (the migrator over `app/drizzle`, connection closed in `finally`); `main` keeps the command's behavior (`Migrations applied successfully`, exit 1 on failure). Verify: `npm run db:migrate -w app` still applies an empty database.
- [x] 1.2 `app/src/main.ts`: call `runMigrations(env)` after `loadEnv()` and before `NestFactory.create`, with a log line per run; a failure logs the error and exits 1. Verify: nothing is registered (no static shell, no session middleware, no listener) when the migration fails.
- [x] 1.3 Spec `app/src/database/migrate.spec.ts`: `runMigrations` on an empty database creates every table of the journal; a second run applies nothing and succeeds; a folder with a migration that cannot be applied rejects with the migration named. Verify: the spec passes against a throwaway database.

## 2. Wizard input and refused creation

- [x] 2.1 `app/src/auth/auth.controller.ts`: `POST /api/bootstrap` parses the body with `wizardSchema.safeParse` and answers `400 fields_invalid` with `issues: [{ path, message }]` on failure. Verify: a controller spec covers a refused input (a short password) and a valid one; the answer of a refused one carries the code and the field.
- [x] 2.2 `app-web/src/pages/SetupPage.tsx`: a refused submit reads the answer's `code` through `errors.<code>` when the catalogs know it, otherwise shows `setup.createFailed` with the status text; never a bare status alone. Verify: a test submits and gets a `400 fields_invalid` → the form stays with the translated message; another gets a `500` → `setup.createFailed`.

## 3. The guard and the not-answering state

- [x] 3.1 `app-web/src/main.tsx` root `beforeLoad`: a bootstrap read that fails (a rejected request or a non-success answer) throws a redirect to `/setup`; `adminExists === false` keeps redirecting there; a success proceeds. Verify: `SetupPage.test.tsx` and a router-guard test cover the three outcomes.
- [x] 3.2 `SetupPage.tsx`: by the state of its bootstrap query — an error shows `setup.unreachable` with a Retry that refetches, and no form; pending shows `common.loading`, no form; success without an account shows the form; success with an account navigates to `/login` (as today). Verify: tests cover the error state (no form in the document, Retry triggers a refetch, the form appears once the read succeeds) and the pending state.
- [x] 3.3 `app-web/src/i18n/en.json` and `fr.json`: `setup.unreachable`, `setup.createFailed`, committed together. Verify: `parity.test.ts` is green.

- [x] 3.4 `app/src/shell.ts`: the shell handlers (the static files, then the return to the single page), registered before the session middleware in `main.ts`. Verify: `shell.spec.ts` serves the page and an asset through a session store that fails on every read, and leaves `/api`, `/mcp` and non-GET requests behind it; on the running application with its database stopped, a request carrying a signed session cookie gets the shell (200) and `/api/bootstrap` a 500.

## 4. Cold start, end to end

- [x] 4.1 Spec `app/src/deployment/cold-start.spec.ts`: a scratch database with no migration, the built application started as a child process against it, then `GET /api/bootstrap` answers `200` with `adminExists: false` and `POST /api/bootstrap` answers `201`. Verify: the spec passes. *Applied as: a scratch database on the test server rather than a container of its own — the same empty database, one Docker dependency fewer. The spec needs a built `app/dist`, as CI builds before it tests.*
- [x] 4.2 By hand on the local stack: `docker compose down --volumes`, `docker compose -f docker-compose.yml -f docker-compose-local.yml up -d --build`, open the shell → the setup wizard, complete it → the login page, sign in. Verify: observed on the stack, recorded in the PR. *Observed on 2026-12-21, in a browser: `/lore` on the empty instance lands on `/setup`, the wizard creates the administrator and leaves for `/login` (the page carries the world named in the wizard), and the sign-in reaches the home page. The log says `Database migrations are up to date` before `DM Assistant listening`.*

## 5. Documentation

- [x] 5.1 `README.md`: the local stack needs no migration step; `npm run db:migrate -w app` is the command that runs the migrations alone (a database the application does not start on). Verify: no step tells to migrate after `up`.
- [x] 5.2 `ARCHITECTURE.md`: §5's migration line says the application applies the pending migrations at startup; §9's Deploy bullet says the new image migrates before it serves. Verify: both sentences match `main.ts`.
- [x] 5.3 `docs/mcp.md`: the operator note that tells to run the migration before the new image says the new image runs it at startup; `docs/testing.md` keeps its escape hatch (a hand-started database is migrated by hand). Verify: no operator note asks for a manual step on a deploy.

## 6. Verification

- [x] 6.1 `npm run build && npm run lint && npm run typecheck && npm run test` at the root. Verify: all green locally and CI green on the PR. *Locally green: build, lint, typecheck; app-web 548, @dm/schemas 103, app 556 passed with 28 skipped (the S3/MinIO and compose specs need the Docker daemon, which lives in WSL — run through the escape hatch of `docs/testing.md`). CI green on the PR, CodeQL included.*
