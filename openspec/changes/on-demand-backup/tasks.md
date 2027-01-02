Implementation on the branch of PR #27, `feat/backups-and-restore` — the same subject, the same pull request, which stays open until both changes are done (decision of 2027-01-02: a merge would deploy to production a subject that is not finished). **R1** = groups 1–4 (the artifact and the run), **R2** = groups 5–8 (the guard, the panel, the documentation, the verification). Proposed on 2027-01-02.

## 1. Contracts and dependency

- [x] 1.1 `packages/schemas/src/error-codes.ts`: add `backup_running`, `backup_not_configured`, `backup_not_found` beside `backup_download_failed`. Verify: the schemas spec lists them once each among the backup codes, and the catalog parity test finds a translation slot for each in `en.json` and `fr.json`.
- [x] 1.2 `packages/schemas/src/backups.ts`: the outcome of a run names the archive (`archiveBytes`, `assetsArchived`, `kind`) in place of the dump-and-mirror figures; the state gains `manual: Array<{ stamp, state: "running" | "ready" | "failed", size?, error? }>`. Verify: the schema specs parse a scheduled and a manual outcome, and refuse a manual entry whose state is `ready` without a size.
- [x] 1.3 `app/package.json`: declare `tar-stream` as a direct dependency at the major already resolved in the lockfile. Verify: `npm ls tar-stream` shows one version, `npm ci` succeeds from the lockfile alone, and the gates stay green.

## 2. The archive

- [x] 2.1 `app/src/backups/layout.ts`: the layout becomes `<prefix>/scheduled/` and `<prefix>/manual/`, each with `<stamp>.tar`, `<stamp>.ok` and `<stamp>.ko`; `dumpEntries` becomes `backupEntries` over the archives of a directory. Verify: the layout spec covers the three names of a stamp, an archive without marker, and a file that is not a run's.
- [x] 2.2 `app/src/backups/manifest.ts`: the manifest — `{ format: 1, kind, takenAt, schema }` — with the schema tag read from `drizzle.__drizzle_migrations`. Verify: a spec against the test database reads the tag of the last applied migration, and the manifest spec pins the JSON of each kind.
- [x] 2.3 `app/src/backups/archive.ts`: a readable that yields `manifest.json`, `database.dump`, then every object of the asset bucket in lexical key order — an object of the trash area under its original key, the live object preferred when both exist — as a tar stream (design decision 2). Verify: a unit spec over a fake store reads the stream back with `tar-stream`'s extractor and finds the entries in that order, with the trash mapping and the live preference; a spec pauses the reader and asserts nothing is requested from the store while it is paused.
- [x] 2.4 `archive.ts` end to end against the store: the stream is the body of `StorageService.putStream`. Verify: an integration spec stores an archive of a seeded bucket through MinIO, lists its entries with `tar-stream` (and, in container mode, with the image's own `tar -tf`), and finds the dump accepted by `pg_restore --list`.

## 3. The run

- [x] 3.1 `app/src/backups/backups.service.ts`: `runBackup(kind)` — manifest, dump, images, marker; the mirror goes with `planMirror`; the cleanup (trash purge, retention) runs for a scheduled run only (design decision 6). Verify: the service spec runs a scheduled and a manual run over a fake store and asserts the order of the writes, the marker last, the absence of cleanup after a manual run.
- [x] 3.2 The refusal of a second run: the manual start is refused with `backup_running` while the flag is set, the scheduled one skips with its warning as today; both refused with `backup_not_configured` without a bucket. Verify: the service spec covers the four cases.
- [x] 3.3 A manual run that fails writes `<stamp>.ko` with the reason and never touches `settings.last_backup`; a scheduled one records its outcome as today. Verify: the service spec fails a dump on each kind and asserts the `.ko` for one, the settings row for the other.
- [x] 3.4 `backup-rules.ts`: the retention lists `scheduled/` alone; the purge and the current-run guard are unchanged. Verify: the rules spec keeps its cases and gains "manual archives are never candidates".
- [x] 3.5 `selectLatestBackup()` and `manualBackups()` — the listing of `manual/` mapped to the state's entries: ready with its size, failed with the reason of its `.ko`, running from the in-memory set, failed as "interrupted" otherwise (design decision 5). Verify: the service spec covers the four states over a fake store, including a stamp in neither marker nor set.
- [x] 3.6 `restore.integration.spec.ts` rewritten around the archive: write a world, run a scheduled backup, wipe the database and the asset bucket, extract the archive, restore with the runbook's commands, compare; plus the round trip of a manual backup. Verify: both round trips pass in container mode; the existing cases (an asset deleted mid-run, the marked backup chosen over an unmarked newer one) are kept.

## 4. The admin endpoints

- [x] 4.1 `app/src/backups/backups.controller.ts`: `POST /api/admin/backups/manual` answers `202` with the stamp and starts the run in the background, throttled to 3 an hour; `GET /api/admin/backups/manual/:stamp` streams the archive as an attachment with its headers at the first byte; `DELETE /api/admin/backups/manual/:stamp` removes the archive, its marker and its failure record — a failed backup that left its record alone is deletable too; `GET /api/admin/backups/database` is removed. Verify: the controller spec covers the three answers (accepted, streaming, deleted), the refusal codes, the headers at the first byte, and a client that walks away.
- [x] 4.2 `backups.controller.integration.spec.ts`: through the real stack, an administrator starts a backup, reads it running then ready, downloads bytes whose first entries are those of the archive, and deletes it; a `dm` account is denied on each route. Verify: the spec passes in container mode and asserts the bucket is empty of that stamp after the deletion.

## 5. The identifier guard

- [x] 5.1 `app/src/assets/assets.service.ts`: the guard reads the trash area alone; the mirror check goes with its `BackupLayout` import. Verify: `asset-trash.integration.spec.ts` keeps its trash case and loses the mirror case; the unit spec covers the refusal and the 503 on a store that cannot answer.
- [x] 5.2 `docs/assets.md`: the identifier paragraph and the `asset_id_taken` row name the trash area only. Verify: no document mentions a mirror check.

## 6. The Backups tab

- [x] 6.1 `app-web/src/api/backups.ts`: `startBackup()`, `downloadBackup(stamp)`, `deleteBackup(stamp)` beside the state. Verify: the api spec covers the three calls, their paths and the download's anchor.
- [x] 6.2 `app-web/src/components/admin/backups-tab.tsx`: the action **Back up now** with its refusals shown beside it; the list of the backups on demand — date, size, state, the reason of a failure — with **Download** for a ready one and **Delete** behind a confirmation for a ready or a failed one; the state refreshed while a backup runs. UI work through the impeccable skills, in the "Ruled Ledger" world of `DESIGN.md`. Verify: the tab spec covers an empty list, a running backup, a ready one (download and confirmed deletion), a failed one with its reason, the three refusals of the action, and reads in French; the impeccable detector reports nothing.
- [x] 6.3 `app-web/src/i18n/en.json` and `fr.json`: every new string in both. Verify: the catalog parity test passes; the French spec of 6.2 passes.

## 7. Documentation

- [x] 7.1 `docs/backup-restore.md`: what an archive holds; the one restore procedure from an archive — extract, `pg_restore` the dump into an empty database, copy the `assets/` of the archive to the asset bucket, start and check; the backups on demand and their two uses; the storage cost in terms of `BACKUP_KEEP`; the proxy setting a large download needs; the previous layout and where its procedure lives. Verify: every command of the restore section is the one `restore.integration.spec.ts` runs; no page describes a mirror or a database-only download.
- [x] 7.2 `README.md` (the Backups section), `ARCHITECTURE.md` §4 (the backups bullet), §6 (the trash area, the guard without the mirror), §9; `.env.example` (the storage cost beside `BACKUP_KEEP`). Verify: no document mentions `db/`, `assets/` as a mirror, or `api/admin/backups/database`.

## 8. Verification (R2's exit)

- [x] 8.1 By hand on a scratch stack (the API standing for the tab, whose every action has its spec): start a backup, watch it ready, download it, list it with `tar -tf`, restore it into a second stack by the runbook and sign in there; delete it from the tab and find the bucket empty of it. Verify: each step observed, and the scratch stack removed afterwards.
- [x] 8.2 `npm run build && npm run lint && npm run typecheck && npm run test` at the root, the exit codes read, not the tails. Verify: green locally and CI green on the PR, Sonar's quality gate included.

## Workflow follow-up

- Archive `backups-and-restore` first, then this one — once both are applied and the PR is merged. Until then the deltas of this change are written against requirements that only the first change defines, which `openspec validate` reports.
