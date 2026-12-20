## Why

A fresh instance does not start. The application container runs `node app/dist/main.js` and nothing else: on an empty database no table exists, `GET /api/bootstrap` and `POST /api/bootstrap` answer `500`, and the first account cannot be created. The README documents the migration as a manual step after `docker compose up` (`docker compose run --rm app npm run db:migrate -w app`), so `docker compose up` alone — the one-command stack the skeleton promises — leaves an instance that looks up and is not.

The PWA hides the reason twice. The router guard treats a failed bootstrap read as "nothing to report" and lets the visitor into the shell, where every page stays blank: no redirect to `/setup`, no message. And the setup wizard shows a refused creation as the bare status text ("Internal Server Error"). A refusal on an invalid form is itself a `500`: `wizardSchema.parse` throws out of the controller.

Reproduced on an empty Postgres with the built application: unmigrated, both bootstrap routes answer `500`; migrated, `adminExists: false` then `201` and the administrator exists.

## What Changes

- **Migrations run at application startup.** Before it listens, the application applies the pending migrations through the existing migrator. A migration that fails stops the startup with the migration named; nothing is served on a database that is not up to date. The `db:migrate` command stays, to run the migrations alone.
- **The PWA says when the application cannot answer.** When the bootstrap read fails, the router leads to `/setup`, which states at once that the application is not answering and offers Retry — never an empty shell, never a form that cannot succeed.
- **The shell is served before any session is read.** A visitor carrying a session cookie used to get a raw `500` for the page itself when the session store did not answer. The shell is public by design (`ARCHITECTURE.md` §8); `/api` and `/mcp` keep the session. Found while verifying this change, on an instance whose database was stopped.
- **The wizard shows why a creation was refused.** A refused creation reads through the error catalogs (`errors.<code>`), a stable code; an input the server refuses answers `400 fields_invalid` with the offending fields instead of `500`.
- **Documentation sync** — the deployment contract moves with the code: README (the migration step is no longer manual), `ARCHITECTURE.md` §5 and §9, `docs/mcp.md` where it tells an operator to run the migration before the new image.
- **Out of scope**: a migration lock for several application instances on one database (the stack runs one); rolling deploys; a separate "unavailable" route; changing the wizard's fields.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `project-skeleton`: the one-command stack is usable on an empty database — the application migrates before it serves; the cold-start scenario says so; the migration tooling requirement names the startup run.
- `accounts-and-admin`: the first-startup wizard states when the application cannot answer and why a creation was refused.

## Impact

- `app/src/database/migrate.ts` — the migration run becomes a function the startup and the command share; `app/src/main.ts` calls it before `NestFactory.create`.
- `app/src/auth/auth.controller.ts` — the wizard's input is parsed into a `400` carrying the offending fields.
- `app/src/shell.ts` (new) — the shell handlers the startup registers before the session middleware.
- `app/src/main.tsx` — the migration at startup; the shell before the session.
- `app-web/src/main.tsx`, `app-web/src/router/root-guard.ts` (new) — the router guard leads to `/setup` when the bootstrap read fails, instead of failing open.
- `app-web/src/pages/SetupPage.tsx` — the not-answering state with Retry; the refused-creation message.
- `app-web/src/i18n/en.json`, `fr.json` — the wizard's new labels, both languages.
- `README.md`, `ARCHITECTURE.md` §5 and §9, `docs/mcp.md`.
- Unchanged: the migrations themselves, the compose files, the MCP server.
