# Proposal

## Why

An administrator cannot take a complete backup when they need one. The only manual action is a database dump, stripped of every image (design decision 8 of `backups-and-restore`, read as "a dump on demand"), and nothing in the product lets them decide *when* a full backup exists. Two situations need exactly that: before an upgrade that may fail and have to be undone, and to carry a world onto another environment — a development stack, a second instance. The scheduled backup answers a different need, an infrastructure failure, on its own clock. Decision 8 is ambiguous on the point, and the review of PR #27 confirmed the gap.

## What Changes

- **One artifact for every backup: an archive holding the database and the images.** A run — scheduled or on demand — produces `<prefix>/<kind>/<timestamp>.tar` and its completion marker. The archive holds a manifest, the database dump and every image under the key the database references. **BREAKING** for the layout of PR #27: the separate dump under `db/` and the append-only asset mirror under `assets/` are replaced by the archive. The mirror goes.
- **The scheduled run writes an archive per run.** Accepted by the DM on 2027-01-02: the images are stored once per kept backup, so the backup store holds up to `BACKUP_KEEP` times the size of the images. The retention applies to archives. The trash area and its purge stay as they are.
- **A backup on demand, from the Backups tab.** An administrator starts one; it runs in the background through the same pipeline as the scheduled run; the tab shows it running, ready or failed with its reason. A ready one downloads from the tab and is deleted from the tab. On-demand backups live under `manual/`, are never touched by the retention, and stay until an administrator deletes them.
- **One restore procedure.** The runbook restores an archive — whichever kind — into an empty database and the asset bucket. The procedure for the dump-plus-mirror layout is removed.
- **The database-only download is removed.** Its need is covered by the archive, whose dump is the file `pg_restore` takes. One manual action, one artifact.
- **Decision 8 is settled:** a backup on demand is a backup produced when the administrator asks for it, complete, and kept until deleted — never a copy of the latest scheduled one. The two kinds differ by scope: the scheduled one covers an infrastructure failure, the one on demand a failed upgrade or a move to another environment.
- The upload guard that refuses an identifier the mirror holds is reduced to the trash area: an archive is self-contained, so an identifier reused after the purge cannot reach an older archive.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `backups-and-restore`: the artifact of a run (archive, marker), the retention on archives, the backup on demand (start, state, download, delete), the removal of the database-only download, the restore from an archive.
- `accounts-and-admin`: the Backups tab hosts the backups on demand — their state, their download and their deletion — in place of the database-only download.
- `assets`: the identifier guard no longer reads the asset mirror, which no longer exists.

## Impact

- **In the same pull request as `backups-and-restore` (#27), which stays open until both changes are done** (decision of 2027-01-02: a merge would deploy to production a subject that is not finished). This change modifies requirements that change introduces; its deltas are written against them, and the two changes are archived together at the end.
- `app/src/backups/` — the run builds an archive streamed to the store (dump, then the images read from the asset bucket), the layout gains `manual/`, the service runs a backup on demand and lists them, the controller gains the start, download and delete routes and loses `GET /database`.
- `app/src/assets/assets.service.ts` — the identifier guard drops its mirror check.
- `app/src/assets/storage.service.ts` — unchanged: the streamed multipart upload and the streamed read are already there.
- `app-web/src/components/admin/backups-tab.tsx`, `app-web/src/api/backups.ts`, both catalogs — the list of the backups on demand and its three actions.
- A direct dependency to write the archive (`tar-stream`, already in the tree through the AWS SDK's upload).
- `packages/schemas` — the backup state and outcome schemas.
- `docs/backup-restore.md`, `ARCHITECTURE.md`, `README.md`, `docs/assets.md`.
- No migration, no new environment variable: `BACKUP_S3_BUCKET`, `BACKUP_S3_PREFIX`, `BACKUP_CRON` and `BACKUP_KEEP` keep their meaning. The image keeps `pg_dump`.
