# Design

## Context

See proposal.md — Why. `backups-and-restore` (PR #27) gives the application a scheduled run — `pg_dump` streamed to the store, an append-only mirror of the images, a completion marker — and a manual download of the database alone. This change lands in the same pull request, which stays open until both are done; nothing of that first layout ships before this one replaces it.

What already exists and is kept as is: `StorageService.putStream` (multipart upload of a stream, 5 MB parts, two in memory) and `StorageService.get` (a streamed read), the dump stream (`DumpStream`: `pg_dump` as a child process, read on demand, killed with its reader), the trash area and its purge rule, the single in-process `running` flag, the retention planner and its guard of the current run, the `settings.last_backup` row, the `AdminGuard` and the throttled download whose headers go with the first byte.

Constraints: the store is never exposed (single door), so a download goes through the application; the application holds nothing on disk that survives it; an image deleted while a run is going must still be in that run's backup.

## Goals / Non-Goals

**Goals:**

- One artifact and one restore procedure for the two kinds of backup.
- A backup on demand that starts at once and runs whatever the size of the images; only the dump touches the container's disk, for as long as the archive is built.
- No new table and no new environment variable.

**Non-Goals:**

- Encryption of the archive by the application (a parked entry of `backups-and-restore`): the archive holds what the dump held.
- A progress percentage: the state is running, ready or failed.
- Deduplicating images between archives.
- Converting the backups stored by the previous layout.

## Decisions

1. **The artifact is an uncompressed `.tar` archive.** A tar is written and read as a sequence: the dump and the images flow into it, entry after entry, with no seek and no central directory to write at the end, which a zip needs. It is not compressed: the dump is in `pg_dump`'s custom format, which compresses, and so are the images. *Alternative: a `.tar.gz` — rejected: CPU spent for almost nothing on already-compressed bytes. Alternative: `.zip` — rejected: it does not stream without a library that seeks, and the application would hold its directory in memory. Alternative: a directory of loose objects (a dump beside the images) — rejected by the DM on 2027-01-02: one file, one behaviour.* The entries' names are short enough for the base tar format (`assets/<uuid>/original` is 51 characters), so no extension header is needed.

2. **The archive is built as a stream, in a fixed order; only the dump is spooled.** A readable yields the entries: `manifest.json`, `database.dump` — the `DumpStream` itself —, then every object of the asset bucket in lexical order of its keys, each read through `StorageService.get`. The readable is the body of `putStream`. Backpressure runs the whole length: the store's upload pauses the tar, the tar pauses `pg_dump` or the object being read. Memory stays at the upload's two parts. *Deviation recorded at implementation (2027-01-02): the decision first said nothing was spooled. A tar header carries the size of its entry, and `pg_dump`'s size is known only once it has run — so the dump is written to a directory of its own under the container's temporary directory (`spoolDump`), its size read, its file streamed into the archive, and the directory removed when the run is over, whichever way it ends. The dump is megabytes where the images are the world's gigabytes: the disk holds the smaller half, the images still never touch it.* *Alternative: write the archive to the container's disk, then upload — rejected: the disk of a container is not sized for a world's images, and nothing would clean a half-written file after a crash.* An object of the trash area is an entry under the key it was trashed from; when a key exists both live and trashed, the live one is the entry — it is the one the gateway serves, and the one the dump references.

3. **The manifest states what the archive is.** `manifest.json` first: `{ "format": 1, "kind": "scheduled" | "manual", "takenAt": "<ISO instant>", "schema": "<tag of the last migration applied>" }`. Everything in it is known before the first byte. The schema tag is read from `drizzle.__drizzle_migrations` at the start of the run: it is what tells an operator whether an archive predates a migration — the very question of a failed upgrade. The application's version is `0.0.0` in every package and would say nothing.

4. **The layout of the backup bucket is `<prefix>/scheduled/` and `<prefix>/manual/`.** Under each: `<stamp>.tar` and its completion marker `<stamp>.ok`. A manual run that fails before its marker writes `<stamp>.ko`, a small JSON object holding the failure's reason, so the tab can show it. *Alternative: keep `db/` for the scheduled ones — rejected: the archive is not a database dump, and a name that says so would mislead an operator reading the bucket.* `db/` and `assets/` of the previous layout are neither read nor written any more.

5. **The state of the backups on demand is the listing of `manual/`, not a table.** Ready: the archive with its `.ok`, its size from the listing. Failed: an archive with a `.ko`, the reason in it. Running: whose stamp is in the service's in-memory set of runs under way — an archive lands in the store only once whole, so a run in progress has nothing in the listing yet, and `manualBackups()` adds the stamps of that set to what the listing shows. Interrupted: an archive with neither marker and not in that set — a restart killed the run — shown as failed, with the reason "interrupted". The listing is read when the state is asked for; a bucket with a few dozen manual archives lists in one request. *Alternative: a `backup_runs` table — rejected: a migration and a second source of truth for what the store already says; the scheduled run's outcome already lives in `settings.last_backup` and stays there.* *Alternative: the `.ko` for the scheduled runs too — unnecessary: their outcome is recorded in `settings`.*

6. **One flag, one pipeline, one lock for the two kinds.** `runBackup(kind)` takes the kind; the scheduled entry point passes `scheduled`, the administrator's request `manual`. Both refuse while the flag is set; the scheduled one skips with a warning as today, the manual one is refused with `backup_running`. Steps, in order: the manifest, the dump, the images, the marker — then, for a scheduled run only, the cleanup (the trash purge and the retention). A manual run destroys nothing: it is a backup, not the maintenance of the store. The retention lists `scheduled/` alone. The outcome of a manual run goes to its `.ko` on failure and to the log, never to `settings.last_backup`, which the tab reads as *the last scheduled run*.

7. **Three routes, and the dump-only one goes.** `POST /api/admin/backups/manual` answers `202` with the stamp at once and starts the run in the background; `GET /api/admin/backups/manual/:stamp` streams the archive as an attachment, its headers going with the first byte as the dump's do today; `DELETE /api/admin/backups/manual/:stamp` removes the archive and whichever marker stands beside it. All three sit behind `AdminGuard`. The start is throttled to 3 an hour like the download was: each one runs `pg_dump` over the whole database and reads every image. The download is throttled to 10 an hour: an operator restores more than one archive in a sitting, and a download that counts for nothing is not a load. `GET /api/admin/backups/database` is removed with its requirement. The new codes are `backup_running`, `backup_not_configured` and `backup_not_found`; they join `backup_download_failed` in the error codes.

8. **The download goes through the application.** The store is internal and stays so; the archive is streamed from the store to the response, and a client that walks away ends the read. *Alternative: a presigned URL — rejected: it would put the store's own address in a response, against the single door.* The runbook tells the operator what a reverse proxy must allow for a large download.

9. **The tab gains a section, and keeps its first one.** The scheduled state stays as it is — configured or not, last run, schedule, retention. Below it: an action **Back up now**, refused with its reason when backups are off or a backup runs; then the list of the backups on demand — date, size, state, the reason of a failure — with, for a ready one, **Download** and **Delete**, the deletion behind a confirmation. *Deviation recorded at implementation (2027-01-02): **Delete** is offered for a failed one too — a failure record would otherwise stay on the store for good, no action of the interface reaching it — and the service deletes a backup on the strength of its record alone, a failed run having often no archive to show — which is also why such a record is listed, failed with its reason, where the listing of `manual/` alone would have shown nothing.* A run makes sure the **asset** bucket exists too: an instance that never held an image has none, and its first backup failed on the listing (found on a scratch stack, 2027-01-02).* Every string in both catalogs.

10. **The identifier guard reads the trash area only.** With an archive per run, the mirror is gone and with it the case it covered: an archive holds the bytes it was built from, so an identifier reused after the purge cannot reach an archive older than the reuse — the later archives hold the new asset's bytes, the earlier ones the old asset's, each matching their own dump. The guard keeps its trash check, which covers the window between a deletion and the purge, and its refusal when the store cannot answer.

11. **`tar-stream` becomes a direct dependency.** It is in the tree already, as a dependency of the AWS SDK's upload; the application declares it at the major already resolved. *Alternative: a tar writer of our own — forty lines for the base format, rejected: the checksum, the padding and the end-of-archive marker are exactly the details a maintained library gets right, for no gain.*

## Risks / Trade-offs

- [The backup store grows with every kept backup] → Accepted by the DM on 2027-01-02: each scheduled backup holds every image, so the store holds up to `BACKUP_KEEP` times the size of the images beside the dumps. The runbook and `.env.example` say it in those terms; an operator who stores a lot lowers `BACKUP_KEEP`.
- [A run lasts as long as its images take to read] → The dump comes first, so the records are on the store early; the images are read one at a time while the application serves. The schedule is at night by default.
- [A download is cut by a proxy's timeout] → The runbook names the setting to raise; a download that ends early is visible as a truncated archive, which `tar` refuses to list.
- [A manual archive without a marker stays in `manual/`] → Intended: nothing under `manual/` is destroyed by the application. It shows as failed and the administrator deletes it from the tab.
- [The manifest's schema tag misleads after a manual intervention on the database] → It is read, not tracked; an operator who tampered with the migrations table knows the archive's true schema better than the manifest does.
- [The state of a manual backup is read from the store] → An unreachable store fails the state request as a whole; the scheduled half of the tab does not depend on the store, and the panel shows the error with a retry.
- [Backups stored by the previous layout become unreachable from the product] → They are few — the layout shipped in no release. The runbook of that version, in the repository's history, restores them; nothing converts them.

## Migration Plan

1. Merge and archive `backups-and-restore` (PR #27).
2. Apply this change: the image is rebuilt as usual; no migration, no new variable.
3. The first scheduled run writes `scheduled/`; `db/` and `assets/` of the previous layout stay in the bucket, unread. An operator may delete them by hand once a scheduled archive they trust exists.

Rollback: the previous image reads `db/` and `assets/` and ignores the rest; the archives of this layout stay in the bucket for the next upgrade.

## Open Questions

- The wording of the failure reason shown for an interrupted manual backup: an explicit "interrupted by a restart" or the application's generic failure line. It changes a catalog string, not a behaviour.
