Implementation on one branch, `feat/backups-and-restore`, opened as a PR: **R1** = groups 1–4, **R2** = groups 5–8, merged at its end.

## 1. The dump pipeline

- [ ] 1.1 `Dockerfile`: the runtime stage installs `postgresql-client-19` from the PostgreSQL community repository (key and version pinned), next to the build stage's Node. Verify: `docker build` succeeds and `docker run --rm <image> pg_dump --version` prints a 19.
- [ ] 1.2 `packages/schemas/src/env.ts`: `BACKUP_S3_BUCKET` (empty default), `BACKUP_S3_PREFIX` (`dm-assistant`), `BACKUP_CRON` (`0 3 * * *`), `BACKUP_KEEP` (14, integer ≥ 0). Verify: `env.test.ts` covers the defaults and the refusal of `BACKUP_KEEP=-1`, naming the variable.
- [ ] 1.3 `app/src/backups/dump.ts`: spawn `pg_dump --format=custom` with the connection in the child's environment (parsed from `DATABASE_URL`), return its stdout as a stream; a non-zero exit rejects with the stderr in the error. Verify: a spec against the test database produces a stream that `pg_restore --list` accepts (run inside the Postgres container in container mode, skipped explicitly otherwise).
- [ ] 1.4 `app/src/backups/storage.ts` (or in `StorageService`): a multipart upload from a stream to a key of a bucket (`@aws-sdk/lib-storage`), `copyObject` between two buckets, `delete`, `listKeys` on a prefix. Verify: an integration spec against the test MinIO uploads 20 MB from a generated stream whose chunks are pulled one at a time (the source asserts it is never asked for a second chunk before the first is consumed — the proof that nothing buffers the whole), copies an object and finds it under the destination key.

## 2. The scheduled run

- [ ] 2.1 `app/src/backups/backups.service.ts`: `runBackup()` — dump → `<prefix>/db/<UTC timestamp>.dump`, mirror the asset bucket to `<prefix>/assets/`, prune, write `last_backup` — and `@Cron(env.BACKUP_CRON)` guarded by a "configured" check and a running flag. Verify: service specs cover an unconfigured instance (no run), a refused concurrent run, the order of the steps and the `last_backup` row (ok and failed shapes).
- [ ] 2.2 Mirror: list both sides, copy the missing keys only. Verify: a spec with three objects on the source and one already mirrored copies exactly two; a spec where a source object was deleted after being mirrored leaves the destination untouched.
- [ ] 2.3 Retention: list `<prefix>/db/`, sort by name (timestamps sort), delete beyond `BACKUP_KEEP`; `0` deletes nothing; nothing deleted when an earlier step failed. Verify: specs for 15 dumps with keep 14, keep 0, and a failed dump step with 15 dumps present (15 remain).
- [ ] 2.4 Startup: the application checks `pg_dump` is present and fails naming it otherwise; it logs whether backups are configured. Verify: `app.module.spec.ts` (or a bootstrap spec) covers a missing binary and the two log lines.
- [ ] 2.5 `BackupsModule` in `app.module.ts`. Verify: the module-graph spec (the one that pins `ReviewModule` away from `McpModule`) still passes; `ScheduleModule.forRoot()` is registered once.

## 3. Compose and environment

- [ ] 3.1 `docker-compose.yml`: `BACKUP_S3_BUCKET: ${BACKUP_S3_BUCKET}` (no default); `docker-compose-local.yml`: defaults it to `dm-assistant-backups`; `.env.example` documents the four variables. Verify: `compose.spec.ts` resolves the deployment stack with and without the bucket, and the local stack with the default.

## 4. The restore round trip (R1's exit)

- [ ] 4.1 Spec `app/src/backups/restore.integration.spec.ts` (container mode): seed two accounts (both roles), three records with a parent→child relationship and a mention, a proposal, an annotation with a decision, one asset (original + thumbnail) referenced by a record; run `runBackup()`; truncate every table and delete every asset object; restore the dump with `pg_restore` in the Postgres container and copy the mirror back; then assert row counts per table, the record's `fields`, the proposal's status, a sign-in with the original password, and the asset's SHA-256. Verify: the spec passes; under the escape hatch it skips explicitly with the reason.
- [ ] 4.2 The restored instance starts: the spec restores a dump taken before the latest migration (take the dump, then un-apply one migration's effects on a scratch copy) and starts the built application against it. Verify: the application applies the pending migration and `GET /api/bootstrap` answers 200.

## 5. Admin endpoints (R2)

- [ ] 5.1 `app/src/backups/backups.controller.ts` — `@Controller("api/admin/backups")` behind `AdminGuard`: `GET /` returns `{ configured, lastRun, keep, schedule }`; `GET /database` (`@Throttle` 3 per hour) streams `pg_dump` of the live database as `dm-assistant-<UTC timestamp>.dump`. Verify: controller specs cover the state's four shapes (unconfigured, never run, ok, failed) and the `dm` refusal on both routes (403); a spec asserts the `@Throttle` decorator on the download.
- [ ] 5.2 `app-web/src/api/backups.ts`: the state read and the download (a navigation to the endpoint, so the browser saves the attachment). Verify: unit tests of the two calls.
- [ ] 5.3 `app-web/src/components/admin/backups-tab.tsx` and the **Backups** tab in `AdminPage.tsx`: the state line (configured or not, last run date and outcome, the reason on failure) and the download action. `admin.tabs.backups` and the tab's labels added to `en.json` and `fr.json` together. Verify: `AdminPage.tabs.test.tsx` asserts eight tabs; a tab test renders the four states and triggers the download; `parity.test.ts` is green. UI work goes through the impeccable skills.

## 6. Documentation (R2)

- [ ] 6.1 `docs/backup-restore.md`: what is backed up and where, the configuration, the two restore paths with their commands, the monthly drill, what the dump contains (hashes, no plaintext) and what a restore does not bring back. Verify: the commands in the runbook are the ones the integration spec executes.
- [ ] 6.2 `README.md`: a "Backups" section pointing at the runbook; `ARCHITECTURE.md` §4 (module list), §5 (the backup line: the application's schedule replaces "cron", the asset mirror, the `last_backup` row) and §9 (the backup bucket variable); `docs/testing.md` (the restore spec's behaviour under the escape hatch); `.env.example`. Verify: no document says "cron" for the backup.

## 7. Verification

- [ ] 7.1 By hand on the local stack: start from a copy of `.env.example`, upload an asset, trigger the run (`docker compose exec app node -e …` calling the service or by setting `BACKUP_CRON` a minute ahead), then list the backup bucket → a dated dump and the mirrored objects; open Admin → Backups → download → `pg_restore --list` on the file. Verify: observed, recorded in the PR.
- [ ] 7.2 `npm run build && npm run lint && npm run typecheck && npm run test` at the root. Verify: green locally and CI green on the PR, CodeQL included.
