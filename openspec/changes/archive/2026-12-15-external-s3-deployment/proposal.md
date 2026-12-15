## Why

The deployment target holds its own S3, configured apart from the application, yet `docker-compose.yml` still started a MinIO and silently substituted development values (`minioadmin` credentials, `dm` / `dm_assistant`, port 3000) for any variable left unset. A deployment could come up on credentials nobody chose, and carried a storage service it does not use (DM decision, 2026-12-15).

## What Changes

- **`docker-compose.yml` is the deployment stack**: the `app` and `postgres` services, nothing else. The `minio` service and its volume leave the file.
- **No default in the compose**: every variable is read from `.env` as `${VAR}`; a variable left unset is reported by compose instead of being replaced. The Postgres healthcheck follows the configured user and database instead of the hard-coded `dm` / `dm_assistant`.
- **`docker-compose-local.yml`** joins the repository as the development override: it adds the internal `minio` service and carries the local defaults for the storage variables and the UI locale. It is used together with the base file (`docker compose -f docker-compose.yml -f docker-compose-local.yml up`) and is never part of a deployment.
- **`.env.example`** documents every variable the compose reads (`APP_PORT`, `PG_USERNAME`, `PG_PASSWORD`, `PG_DB`, `UI_LOCALE`, the five `S3_*`), with the local values.
- README, `docs/assets.md` and `ARCHITECTURE.md` (§1 diagram, §6 storage line, §9 compose line) describe the split.
- Unchanged: the application's own configuration defaults (`packages/schemas` env schema), the CI service containers, the image.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `project-skeleton`: the "One-command dev stack" requirement described a base compose starting `app`, `postgres` and `minio`. It now describes a deployment compose holding `app` and `postgres` with no variable default and no storage service, and a local override adding the storage service.

## Impact

- `docker-compose.yml`, `docker-compose-local.yml` (new), `.env.example`.
- `README.md`, `docs/assets.md`, `ARCHITECTURE.md`.
- Anyone running `docker compose up` on the base file alone must now set every variable in `.env` and point `S3_*` at a reachable store; developers add the local override.
- `AGENTS.md` §6 still says "Postgres and MinIO are internal": it is the repository's instruction file and is left to the DM to reword.
