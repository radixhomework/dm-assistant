## Context

`app/src/main.ts` boots Nest, registers the static shell and the session middleware, then listens. `app/src/database/migrate.ts` is the `db:migrate` command: Drizzle's migrator over `app/drizzle`, exit 1 on failure. Nothing connects the two. The container's `CMD` is `node app/dist/main.js`; the compose has no restart policy and no healthcheck on `app`. `postgres` is healthy when `app` starts (`depends_on`), so the connection is there — the tables are not.

On an empty database: `GET /api/bootstrap` answers `500` (`users` does not exist), `POST /api/bootstrap` likewise. Measured on the built application against an empty Postgres 19.

In the PWA, the root route's `beforeLoad` reads `/api/bootstrap` and, on a failed read, "fails open": it lets the route render. Every page then waits on `/api/auth/me`, which fails the same way, and renders nothing. `SetupPage` queries the same route: pending forever on that failure, and a refused submit shows `res.statusText`. The wizard's input is `wizardSchema.parse(body)` in the controller, with no global validation filter in the app: a refused input is a `500`.

`accounts-and-admin` already requires that every route redirects to `/setup` until the first account exists. `project-skeleton` requires a one-command stack and a repeatable `migrate` command.

See proposal.md for motivation and scope, and `specs/` for the required behavior.

## Goals / Non-Goals

**Goals**
- `docker compose up` on an empty database gives a usable instance, with no step after it.
- A startup on a database that cannot be brought up to date fails loudly and serves nothing.
- The visitor is never left with an empty shell or a mute form.

**Non-Goals**
- Migrating several application instances at once — the stack runs one.
- Rolling restarts, zero-downtime deploys.
- A dedicated "unavailable" route.
- Backfilling or rewriting any existing migration.

## Decisions

1. **The startup runs the migrations, in-process, before Nest boots.** `migrate.ts` exports `runMigrations(env)` (the migrator over `app/drizzle`); its `main` stays the `db:migrate` command, and `main.ts` calls `runMigrations(env)` first — after the configuration is validated, before `NestFactory.create`. The application never holds a connection to a schema it did not bring up to date. A failure logs the error and exits 1; a container that exits is a visible failure. Drizzle applies every pending migration in one transaction and reports only the refused statement, so a failure leaves the database exactly as it was, and `runMigrations` names the migration by looking that statement up in the files still pending (it names none when the database was not reached). *Alternative: a compose `command` that chains the migrate command and the server — rejected: a container started any other way (`docker run`, another compose, the dev stack) would skip it again; the contract would live in a YAML file rather than in the application. Alternative: a startup module inside Nest — rejected: the static shell and the session middleware would be registered before the migration ran.*

2. **No migration lock.** Drizzle's migrator (0.45.4) takes no advisory lock; two processes migrating one database at once could race. The deployment stack is one `app` service, and `db:migrate` is a one-off an operator runs while the app is stopped or already migrated. A lock is a follow-up the day a second instance exists. Recorded as a risk below.

3. **A failed bootstrap read leads to `/setup`, which says so.** The root guard keeps its redirect for `adminExists === false`; a read that fails — unreachable or not a success — now throws a redirect to `/setup` instead of failing open. `SetupPage` renders by the state of its bootstrap query: an error shows a line saying the application is not answering and a Retry button (the query refetches); a pending state shows the loading label; a success with no account shows the form; a success with an account navigates to `/login`, as today. *Alternative: a new `/unavailable` route — rejected: one more surface for one message, and the setup page is already the entry point of an instance that has not said whether it is set up. Trade-off accepted: a visitor who asked for a deep link lands on the login page after a successful retry, not back on that link.*

3b. **One attempt on the setup page.** Its bootstrap query does not retry: the default retries held the loading line for about seven seconds before the not-answering line, where the line and its Retry button are the recovery.

4. **A refused creation reads through the catalogs.** The wizard's submit reads the answer's stable `code` when there is one and translates it (`errors.<code>`); otherwise a `setup.createFailed` line carries the status text. The controller parses the input with `safeParse` and answers `400 fields_invalid` with `issues: [{ path, message }]`, the shape `validateFields` already gives the review and the edit form. The rate limit on the route (`3` per minute) answers `429`: its message goes through the same fallback line. *Alternative: mapping every wizard rule to a new code — rejected: the form already enforces the same bounds client-side, and the server's message names the field.*

4b. **The shell is served before the session is read.** Found while verifying decision 3: with the database stopped, a browser carrying a session cookie (anyone who ever signed in on that host) received a raw `500` for the page — the session store was read before the shell, so the not-answering page could never show. `shellHandlers(dist)` (the static files, then the return to the single page for a GET outside `/api` and `/mcp`) is registered before the session middleware; Nest mounts its routes after, as before. The shell is public by design (ARCHITECTURE §8); nothing behind `/api` or `/mcp` moves. Approved by the DM during the implementation, outside the first draft of this design.

5. **The documentation moves with the code.** README: the local stack needs no migration step, and `db:migrate` is named as the command that runs the migrations alone. `ARCHITECTURE.md` §5 (the migrations line) and §9 (Deploy: pulling the repo rebuilds, restarts, and the new image migrates before it serves). `docs/mcp.md`'s operator note, where it says to run the migration before the new image, says instead that the new image runs it at startup.

## Risks / Trade-offs

- [Two processes migrate one database at once] → One `app` service per stack; the command is a one-off. No lock before a second instance exists.
[- A migration that fails leaves the instance down] → Intended. Nothing is applied: Drizzle runs the pending migrations in one transaction. the previous image ignores the newer, additive migrations and can be restarted on the same schema; the failure is in the container log with the migration named.
- [The migration runs on every start, including a database already up to date] → The migrator reads its own table and applies nothing; a no-op of one query.
- [A visitor with a deep link lands on the login page after an outage] → Accepted in decision 3.
- [`/setup` becomes the page shown when the API is down on a bootstrapped instance] → Its text says the application is not answering, not that the instance is new; the form stays hidden until the application answers.

## Migration Plan

No schema migration. Deploy = pull, rebuild, restart: the new container migrates at startup, before it serves. A stack whose database is already up to date sees a no-op. Rollback = restart the previous image on the same schema: every migration so far is additive.

## Open Questions

- None for this change. A restart policy for `app` (compose `restart:`) and a healthcheck are worth their own decision with P6 — out of scope here.
