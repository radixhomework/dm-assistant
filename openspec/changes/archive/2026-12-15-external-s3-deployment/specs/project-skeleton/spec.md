## MODIFIED Requirements

### Requirement: One-command dev stack
The repository SHALL provide a `docker-compose.yml` that starts an `app` service (NestJS) and a `postgres` service on an internal network, and no storage service: the application is configured against an S3-compatible storage hosted outside the compose. Every variable the compose reads SHALL come from the environment (`.env`) with no default in the file, and `.env.example` SHALL document each of them. Neither Postgres nor any storage service SHALL expose a port outside the compose network, and the application SHALL reach a storage service only by its internal service name. After startup, the application shell SHALL be reachable at the app's configured port.

The repository SHALL also provide a `docker-compose-local.yml` override that, used together with `docker-compose.yml`, adds an S3-compatible storage service (`minio`) and local defaults for the storage variables and the UI locale. The override SHALL be a development convenience only and is never part of a deployment.

#### Scenario: Cold start from a clean checkout
- **WHEN** a developer clones the repository, copies `.env.example` to `.env`, points the storage variables at a store hosted outside the compose and runs `docker compose up`
- **THEN** the app and postgres services start, no storage service is started, and the application shell is served at the configured port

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
