## MODIFIED Requirements

### Requirement: One-command dev stack
The repository SHALL provide a `docker-compose.yml` whose `docker compose up` starts an `app` service (NestJS), a `postgres` service and an S3-compatible storage service (`minio`) on an internal network. Neither Postgres nor MinIO SHALL expose a port outside the compose network, and the application SHALL reach the storage only by its internal service name. After startup, the application shell SHALL be reachable at the app's configured port. The MinIO service is a development convenience: in production the application is configured against an S3-compatible storage hosted outside the compose.

#### Scenario: Cold start from a clean checkout
- **WHEN** a developer clones the repository, copies `.env.example` to `.env` and runs `docker compose up`
- **THEN** the app, postgres and minio services start, and the application shell is served at the configured port

#### Scenario: Postgres stays internal
- **WHEN** the compose stack is inspected
- **THEN** no host port is published for the postgres service

#### Scenario: Storage stays internal
- **WHEN** the compose stack is inspected
- **THEN** no host port is published for the minio service, and the app service's storage variables name `minio` as the host

### Requirement: Typed instance configuration
The application SHALL load its configuration from environment variables (`.env` in development) and validate it at startup with a schema shared through `packages/schemas`. Invalid configuration SHALL prevent startup with a clear error naming the offending variable. `UI_LOCALE` and `AUTHORING_LOCALE` SHALL accept only `en` or `fr` and default respectively to `en` and `en`. The storage variables (`S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`) SHALL be part of the same schema, with development defaults, and their validity SHALL not require the storage to be reachable at startup. The repository SHALL provide a `.env.example` documenting every variable.

#### Scenario: Valid defaults
- **WHEN** the application starts with only the documented variables set to their defaults
- **THEN** startup succeeds with UI locale `en` and authoring locale `en`

#### Scenario: Invalid locale rejected
- **WHEN** the application starts with `UI_LOCALE=de`
- **THEN** startup fails with an error naming `UI_LOCALE`

#### Scenario: Invalid storage variable rejected
- **WHEN** the application starts with an empty `S3_BUCKET`
- **THEN** startup fails with an error naming `S3_BUCKET`
