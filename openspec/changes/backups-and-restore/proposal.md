## Why

A campaign's lore is irreplaceable (`GOVERNANCE.md`) and the product's success criterion is that "a restored backup returns everything" (`PRODUCT.md` §5). Nothing in the repository backs anything up today: `ARCHITECTURE.md` §5 and §9 and `AGENTS.md` §6 record a daily `pg_dump` to S3 with a periodically tested restore as non-negotiable, and the roadmap schedules it in P6. The assets live in the operator's S3-compatible store, outside the compose, so a database dump alone would bring back records that point at images that no longer exist.

## What Changes

- **A daily database backup, run by the application.** A scheduled task dumps the database with `pg_dump` and streams the dump to an S3-compatible store. It runs in the application process, as the coherence audit does — no host cron and no added compose service (decision of the DM, 2026-12-25).
- **A daily mirror of the assets.** The same run copies every object of the asset bucket that the backup store does not hold yet (originals and thumbnails). Asset objects are never rewritten, so "present at the destination" is the whole rule; the mirror is append-only and keeps the assets deleted since.
- **Retention.** Database dumps older than the configured number are deleted; the asset mirror is never pruned.
- **Backups are off until a bucket is configured.** With no backup bucket the scheduled run does not run, and the administration says so.
- **A manual database download from the admin panel.** A new **Backups** tab shows the state of the backups (configured or not, the last run's date and outcome) and lets an administrator download a dump of the database as it stands, without waiting for the schedule.
- **A restore procedure and its automated test.** A runbook restores a dump and the asset mirror into a fresh stack; a test performs the round trip — data and assets written, backed up, wiped, restored, compared.
- **Documentation sync** — `ARCHITECTURE.md` §5 and §9 ("cron" becomes the application's schedule; the asset mirror is recorded), `README.md`, `.env.example`, a new `docs/backup-restore.md`.
- **Out of scope**: restoring from the admin panel; backing up to a store other than the assets' own endpoint; a point-in-time or incremental backup; an on-demand "back up now" button; pruning the asset mirror.

## Capabilities

### New Capabilities

- `backups-and-restore`: the daily database backup and asset mirror, their retention, the state and manual download in the admin panel, and the restore round trip.

### Modified Capabilities

- `accounts-and-admin`: the admin panel gains a **Backups** tab (eight tabs).
- `project-skeleton`: the backup variables join the typed instance configuration, the deployment compose passes the backup bucket with no default, and the development override defaults it.

## Impact

- `app/src/backups/` (new module): the scheduled run (`pg_dump` as a child process, the stream uploaded to S3, the asset mirror, the retention), the state, the two admin endpoints.
- `app/src/app.module.ts`, `app/src/auth/admin.guard.ts` (reused) — the module and its admin-only controller.
- `Dockerfile` — the runtime stage installs `pg_dump` of the database's major version (from the PostgreSQL community repository); the `node:26-slim` base does not carry it.
- `packages/schemas/src/env.ts` — `BACKUP_S3_BUCKET`, `BACKUP_S3_PREFIX`, `BACKUP_CRON`, `BACKUP_KEEP`.
- `docker-compose.yml`, `docker-compose-local.yml`, `.env.example`.
- `app-web/src/pages/AdminPage.tsx`, `app-web/src/components/admin/backups-tab.tsx` (new), `app-web/src/api/backups.ts` (new), the `fr` and `en` catalogs.
- `docs/backup-restore.md` (new), `README.md`, `ARCHITECTURE.md` §4 (the module list), §5 and §9.
- Dependencies: the S3 multipart upload package of the AWS SDK (streamed upload, no whole dump in memory).
- Unchanged: the database schema (the last run's outcome is written to the existing `settings` table), the asset gateway, the MCP server.
