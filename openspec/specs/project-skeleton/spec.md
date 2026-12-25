# project-skeleton Specification

## Purpose

Establishes the runnable skeleton of DM Assistant: the monorepo layout, the one-command dev stack, the NestJS modulith boundary serving API and PWA shell, instance configuration loading, the bilingual i18n catalog rule, database migration tooling, and the CI quality gate that every later phase builds on.

## Requirements

### Requirement: One-command dev stack
The repository SHALL provide a `docker-compose.yml` that starts an `app` service (NestJS) and a `postgres` service on an internal network, and no storage service: the application is configured against an S3-compatible storage hosted outside the compose. Every variable the compose reads SHALL come from the environment (`.env`) with no default in the file, and `.env.example` SHALL document each of them. Neither Postgres nor any storage service SHALL expose a port outside the compose network, and the application SHALL reach a storage service only by its internal service name. After startup, the application shell SHALL be reachable at the app's configured port, and the instance SHALL be ready: an empty database needs no step after `docker compose up`.

The repository SHALL also provide a `docker-compose-local.yml` override that, used together with `docker-compose.yml`, adds an S3-compatible storage service (`minio`) and local defaults for the storage variables and the UI locale. The override SHALL be a development convenience only and is never part of a deployment.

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

### Requirement: Typed instance configuration
The application SHALL load its configuration from environment variables (`.env` in development) and validate it at startup with a schema shared through `packages/schemas`. Invalid configuration SHALL prevent startup with a clear error naming the offending variable. `UI_LOCALE` SHALL accept only `en` or `fr` and default to `en`. The application SHALL have no content-language environment variable (decision of 2026-11-09). The storage variables (`S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`) SHALL be part of the same schema, with development defaults, and their validity SHALL not require the storage to be reachable at startup. The repository SHALL provide a `.env.example` documenting every variable.

#### Scenario: Valid defaults
- **WHEN** the application starts with only the documented variables set to their defaults
- **THEN** startup succeeds with UI locale `en`

#### Scenario: Invalid locale rejected
- **WHEN** the application starts with `UI_LOCALE=de`
- **THEN** startup fails with an error naming `UI_LOCALE`

#### Scenario: Invalid storage variable rejected
- **WHEN** the application starts with an empty `S3_BUCKET`
- **THEN** startup fails with an error naming `S3_BUCKET`

### Requirement: Bilingual UI catalogs
Every user-facing string of the frontend SHALL come from the i18n catalogs, which SHALL exist for both `fr` and `en`. The two catalogs SHALL contain identical key sets; a key present in one language and missing in the other SHALL fail the build. The catalogs SHALL be seeded with the shell labels in both languages.

#### Scenario: Catalog parity
- **WHEN** the CI catalog-parity check runs
- **THEN** it passes only when `fr` and `en` catalogs expose identical key sets

#### Scenario: Language switch
- **WHEN** the UI locale is set to `fr` and the shell is rendered
- **THEN** all shell labels display in French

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

### Requirement: CI quality gate
The repository SHALL provide a GitHub Actions workflow that runs on every push and pull request: lint, typecheck, unit tests with coverage, the i18n catalog-parity check, and a build of the whole workspace. The workflow SHALL then run a SonarQube analysis and fail when the Sonar quality gate is not passed. The workflow SHALL fail when any step fails.

#### Scenario: Green pipeline on the skeleton
- **WHEN** the workflow runs on the skeleton commit
- **THEN** all steps pass, including the Sonar analysis

#### Scenario: Failing test blocks merge
- **WHEN** a commit contains a failing unit test
- **THEN** the workflow fails

#### Scenario: Failing quality gate blocks merge
- **WHEN** the Sonar quality gate is not passed
- **THEN** the workflow fails

### Requirement: Deployment session secrets are explicit
The deployment compose SHALL pass `SESSION_SECRET` and `COOKIE_SECURE` to the application container as the environment sets them, with no default of its own; when the environment does not set them the container receives them empty, and the application SHALL then refuse to start, with an error naming the variable. The development override SHALL provide development defaults for both, so a local stack starts from a copied `.env.example`. `.env.example` SHALL document the two variables.

#### Scenario: Deployment without a secret does not start
- **WHEN** the deployment stack is started without `SESSION_SECRET` in the environment
- **THEN** the application refuses to start, with an error naming `SESSION_SECRET`

#### Scenario: Deployment without the cookie flag does not start
- **WHEN** the deployment stack is started without `COOKIE_SECURE` in the environment
- **THEN** the application refuses to start, with an error naming `COOKIE_SECURE`

#### Scenario: Deployment with both set passes them
- **WHEN** the deployment stack is started with `SESSION_SECRET` and `COOKIE_SECURE=true` in the environment
- **THEN** the application container receives both values

#### Scenario: Local stack starts from the example file
- **WHEN** the local stack is started with a copy of `.env.example` as `.env`
- **THEN** the application container starts, with the development secret
