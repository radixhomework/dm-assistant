## Context

See proposal.md for motivation. What shapes the approach:

- The coherence audit already runs on a schedule inside the application: `AuditModule` imports `ScheduleModule.forRoot()` and `@Cron(AUDIT_CRON)` calls a service method; the outcome is logged. `BackupsModule` follows the same shape.
- `StorageService` (`app/src/assets/storage.service.ts`) wraps `@aws-sdk/client-s3` against one endpoint: `put`, `get`, `head`, `exists`, `delete`, `listKeys`. Asset objects live under `assets/<id>/original` and `assets/<id>/thumbnail.webp`; an upload over an existing id is refused, so an object's key never changes content.
- The runtime image is `node:26-slim` with no PostgreSQL client. The database is `postgres:19-alpine`; `pg_dump` must be of the same major or newer to dump it.
- `DATABASE_URL` carries the application's role and password; the compose builds it from `PG_USERNAME`, `PG_PASSWORD`, `PG_DB`.
- The admin panel (`AdminPage.tsx`) holds seven tabs; administrative endpoints sit under `api/admin/...` behind `AdminGuard`.
- `app/src/settings` stores keyed JSON values (`max_upload_mb`, `calendar`).
- `docs/testing.md`: the database-backed specs run against throwaway Postgres and MinIO containers (Testcontainers), or the escape hatch.

## Goals / Non-Goals

**Goals**
- A dump is produced with no whole file in memory and no temp file on the container's disk.
- The manual download and the scheduled backup produce the same kind of dump, through the same code.
- The restore is proven by a test, not only by a document.

**Non-Goals**
- Restoring from the admin panel, point-in-time recovery, a backup store on another endpoint than the assets'.
- Encrypting the dump at rest: the store is the operator's (its encryption and access policy are theirs); recorded in Risks.

## Decisions

1. **`pg_dump` in the application container, as a child process.** The runtime stage of the `Dockerfile` installs `postgresql-client-19` from the PostgreSQL community apt repository (pinned to the server's major, as `postgres:19-alpine` is). `BackupsService` spawns `pg_dump --format=custom` with the connection passed through the child's environment (`PGHOST`, `PGUSER`, … parsed from `DATABASE_URL`), never on the command line where `ps` would show the password. The custom format is compressed, is restored selectively or wholly with `pg_restore`, and is what both the scheduled run and the manual download produce. *Alternative: a sidecar service on the `postgres` image — rejected by the DM (the compose stays app + postgres). Alternative: a logical dump written from Node (`postgres` queries of every table) — rejected: a second implementation of a tool that exists, and a hand-maintained table list.*

2. **The dump streams to S3; it is never spooled whole.** `pg_dump`'s stdout feeds a multipart upload (`@aws-sdk/lib-storage`), as the asset gateway streams an upload. The object is `<prefix>/db/<UTC timestamp>.dump`. An aborted run leaves no partial object visible as a backup: the multipart upload is aborted on failure.

3. **One bucket to configure, the assets' credentials.** `BACKUP_S3_BUCKET` enables the scheduled backup; the endpoint, region and credentials are the storage's (`S3_*`). The bucket is created on first use, as the asset bucket is. `BACKUP_S3_PREFIX` (default `dm-assistant`) keeps the layout movable, and lets two instances share a bucket. *Alternative: a separate credential set (`BACKUP_S3_*` complete) — rejected for now: four more variables for a personal instance; the day an operator wants a write-only backup key, the variables are additive.*

4. **The asset mirror is a server-side copy, append-only.** Each run lists the asset bucket and the backup store's `<prefix>/assets/` prefix, and copies the missing keys with `CopyObjectCommand` — the store copies, the bytes do not pass through the application. "Present at the destination" is the rule because an asset object is never rewritten. Nothing is ever deleted from the mirror: an asset deleted by mistake is recoverable from yesterday's mirror, and thumbnails (100 kB each, WebP) are not worth a special rule. *Alternative: mirroring originals only and regenerating thumbnails on restore — rejected: regeneration needs the application's sharp pipeline in the restore path, for a storage saving of a few percent.*

5. **The order is dump, mirror, prune — and nothing is pruned on failure.** The dump first (the records that reference the assets matter more than the assets), the mirror second, the retention last and only on a run whose two first steps succeeded. A failure anywhere leaves the previous dumps intact and is recorded as the last run's outcome. A single in-process flag refuses a second concurrent run.

6. **The last run's outcome lives in `settings`.** Key `last_backup`: `{ at, status: "ok" | "failed", dbBytes?, assetsCopied?, error? }`. No new table; the admin tab reads it through `GET /api/admin/backups`. *Alternative: the last-run marker as an object on the backup store — rejected: the tab would then depend on the store being reachable to say anything, and an unconfigured instance must still answer.*

7. **The manual download is a dump on demand, not a copy of the latest scheduled dump.** `GET /api/admin/backups/database` runs the same dump pipeline and streams it to the browser as an attachment (`dm-assistant-<timestamp>.dump`). It needs no backup bucket, so it works on the local stack and on an instance whose backups are off. Rate-limited at 3 per hour per account (`@Throttle`, the opt-in guard's pattern). *Alternative: serving the newest stored dump — rejected: the DM asked for a dump of what stands now; a stored one is up to a day old.*

8. **The restore test is an integration spec in container mode.** `app/src/backups/restore.integration.spec.ts`: seed (accounts, records with relationships, a proposal, an annotation, an asset with its thumbnail), run the backup, truncate every table and delete every asset object, then restore — `pg_restore` executed inside the Postgres container (`pg_restore -d <db> --no-owner --no-privileges`, the test's container has the binary), the objects copied back with `CopyObjectCommand` — and compare: row counts per table, a record's fields, an asset's bytes by hash. It skips explicitly under the escape hatch unless the database's container can be exec'd (documented in `docs/testing.md`). *Alternative: a restore script run by hand only — rejected: "tested periodically" without an automated test decays.*

9. **The runbook is written for the operator, the test guards the mechanism.** `docs/backup-restore.md`: what is backed up and where, the two restore paths (database: download a dump or take the newest on the store, `pg_restore` into a fresh stack; assets: `aws s3 sync` from the mirror to the asset bucket), the periodic drill (a scheduled calendar entry — restore the latest dump into a scratch stack monthly), and what a restore does not bring back (nothing today: every table is in the dump, every object in the mirror).

## Risks / Trade-offs

- [The image depends on the PostgreSQL community apt repository at build time] → The repository key and the package are pinned by the Dockerfile; a build that cannot reach it fails loudly rather than starting without `pg_dump`. The application checks for the binary at startup and fails naming it — backups are non-negotiable, an instance that cannot dump does not start.
- [The dump is not encrypted by the application] → It holds password hashes (argon2id) and token hashes (SHA-256), never a plaintext password or a token secret. The store's encryption and access policy are the operator's; the runbook says so. A `pgcrypto`-based encryption is a parking-lot entry.
- [The mirror doubles the asset storage on the operator's store] → Accepted by the DM on 2026-12-25 (database + assets). The mirror is never pruned: a long-lived instance keeps its deleted assets.
- [`pg_dump` and the server major drift apart] → The Dockerfile pins the client to the server image's major; the integration spec runs the real binary against the real server image, so a bump of either without the other fails CI.
- [The scheduled run overlaps a heavy editing session] → `pg_dump` reads a snapshot and competes for I/O only; 03:00 by default, configurable.
- [A `dm` account's download request reaches the controller] → `AdminGuard`, as every `api/admin` route; a controller spec pins the refusal.
- [`PRODUCT.md` §5 says "history"] → No per-record version history exists (dropped 2026-11-21); the proposals, annotations and their decisions are in the dump. The criterion's wording is the DM's to keep or adjust — flagged in the proposal, not rewritten.

## Migration Plan

No schema migration: the `settings` row is written on the first run. Deploy = pull, rebuild (the new image carries `pg_dump`), restart. `.env` gains `BACKUP_S3_BUCKET` (optional: off without it). Rollback = the previous image; the stored dumps stay readable (`pg_restore` of an older dump is independent of the application version).

## Open Questions

- None.
