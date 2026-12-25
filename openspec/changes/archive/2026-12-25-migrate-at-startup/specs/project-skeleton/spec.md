## MODIFIED Requirements

### Requirement: One-command dev stack
The repository SHALL provide a `docker-compose.yml` that starts an `app` service (NestJS) and a `postgres` service on an internal network, and no storage service: the application is configured against an S3-compatible storage hosted outside the compose. Every variable the compose reads SHALL come from the environment (`.env`) with no default in the file, and `.env.example` SHALL document each of them. Neither Postgres nor any storage service SHALL expose a port outside the compose network, and the application SHALL reach a storage service only by its internal service name. After startup, the application shell SHALL be reachable at the app's configured port, and the instance SHALL be ready: an empty database needs no step after `docker compose up`.

#### Scenario: Cold start from a clean checkout
- **WHEN** a developer clones the repository, copies `.env.example` to `.env`, points the storage variables at a store hosted outside the compose and runs `docker compose up`
- **THEN** the app and postgres services start, no storage service is started, and the application shell is served at the configured port

#### Scenario: A fresh instance is usable after startup
- **WHEN** the stack starts on an empty database and a visitor opens the application
- **THEN** the visitor is led to the setup flow, and completing it creates the administrator account and the world

#### Scenario: The compose substitutes no value
- **WHEN** a variable the compose reads is left unset in the environment
- **THEN** the compose reports it as unset instead of starting with a value chosen by the compose file

#### Scenario: Postgres stays internal
- **WHEN** the compose stack is inspected
- **THEN** no host port is published for the postgres service

#### Scenario: Storage stays internal
- **WHEN** both compose files are given to `docker compose up`
- **THEN** the app, postgres and minio services start, no host port is published for the minio service, and the app service's storage variables name `minio` as the host

#### Scenario: Local stack starts from the example environment
- **WHEN** `.env.example` is copied to `.env` unedited and both compose files are given to `docker compose up`
- **THEN** the stack starts and the application builds with the UI locale `en`

### Requirement: Database migration tooling
The repository SHALL provide Drizzle-based migration tooling with a repeatable `migrate` command, and a first migration creating the `settings` table (`key` unique, `value`, `updated_at`). Applying migrations to an empty Postgres database SHALL succeed. The application SHALL apply the pending migrations at its startup, before it serves any request; the `migrate` command SHALL remain for running them alone.

#### Scenario: Migrate an empty database
- **WHEN** the migrate command runs against an empty database
- **THEN** the `settings` table exists and the command completes successfully

#### Scenario: Startup on an empty database
- **WHEN** the application starts against a database that carries no migration
- **THEN** every migration is applied before the first request is served, and `GET /api/bootstrap` answers that no account exists

#### Scenario: Startup on an up-to-date database
- **WHEN** the application starts against a database that carries every migration
- **THEN** no migration is applied again and the startup proceeds

#### Scenario: A failing migration stops the startup
- **WHEN** a migration cannot be applied
- **THEN** the startup fails with an error naming that migration, the database is left as it was, and the application serves nothing

### Requirement: Single-door application server
The NestJS application SHALL serve three things from one process and one origin: the REST API under `/api`, the MCP mount under `/mcp` (transport wired, no tools), and the built frontend shell as static files. A health endpoint under `/api` SHALL report application liveness. The shell SHALL be served before any session is read; `/api` and `/mcp` SHALL still pass through the session.

#### Scenario: Health check
- **WHEN** a client calls the health endpoint under `/api`
- **THEN** the application responds with a success status

#### Scenario: Shell is served
- **WHEN** a client requests the root path
- **THEN** the built frontend shell is served by the application process

#### Scenario: Shell is served when no session can be read
- **WHEN** a visitor carrying a session cookie requests an application route while the session store does not answer
- **THEN** the built frontend shell is served

#### Scenario: The API stays behind the session
- **WHEN** a request under `/api` or `/mcp` reaches the application
- **THEN** it passes through the session middleware, whatever the visitor carries
