# Tasks — external-s3-deployment

## 1. Compose files

- [x] 1.1 `docker-compose.yml`: keep `app` and `postgres`, remove the `minio` service and its volume, replace every `${VAR:-default}` by `${VAR}`, make the Postgres healthcheck read the service's own variables. Verify: `docker compose config` renders the two services and reports an unset variable when one is missing from the environment.
- [x] 1.2 `docker-compose-local.yml`: the override adding the internal `minio` service (pinned by digest, no published port) and the local defaults for the storage variables and the UI locale. Verify: `docker compose -f docker-compose.yml -f docker-compose-local.yml config` renders app, postgres and minio.
- [x] 1.3 `.env.example`: document `APP_PORT`, `PG_USERNAME`, `PG_PASSWORD`, `PG_DB`, `UI_LOCALE` and the five `S3_*` variables; `S3_ENDPOINT` stays commented out, since a value meant for running outside Docker would override the local stack's `minio` host. Verify: from a copied `.env.example`, the local override resolves `S3_ENDPOINT` to `http://minio:9000` and no other variable warns.

## 2. Documentation and specification

- [x] 2.1 README (local stack command, the role of each file), `docs/assets.md` (operator setup), `ARCHITECTURE.md` (§1 diagram, §6 storage line, §9 compose line). Verify: no document says the base compose starts a MinIO.
- [x] 2.2 Delta spec on `project-skeleton` ("One-command dev stack"). Verify: `openspec validate external-s3-deployment`.

## 3. Verification

- [x] 3.1 Bring the local stack up with both files and confirm the shell and `/api/health` answer, then confirm the base file alone resolves without any storage service. Verify: observed on the development stack.
