# Backups and restore

The application backs itself up: every day, and whenever an administrator asks, it takes **one archive** holding the whole database and every image, and stores it outside the instance. This page is the operator's: what is kept, where, how to configure it, and how to bring it all back.

The mechanism is proven by a test, not only by this page: `app/src/backups/restore.integration.spec.ts` writes a world, backs it up, wipes the database and the images, restores them with the commands below, and compares — for a scheduled backup and for one on demand. Run it after any change here.

## What a backup is

One backup is **one `.tar` archive**, uncompressed, holding everything the instance needs to come back. Both kinds of backup produce the same archive; only their clock and their keeping differ.

| | Scheduled | On demand |
|---|---|---|
| When | Every day at the configured time | When an administrator clicks **Back up now** |
| Covers | An infrastructure failure: the instance or its store is lost | An upgrade that went wrong; carrying the world to another environment |
| Kept | The last `BACKUP_KEEP` | Until it is deleted by hand — never pruned |
| Where | `<prefix>/scheduled/<stamp>.tar` | `<prefix>/manual/<stamp>.tar` |

A run, whichever its kind, in this order:

1. **The manifest** — a small `manifest.json` at the head of the archive: the format number, the kind of backup, the instant it was taken, the last schema migration the database had applied.
2. **The database** — a complete dump (`pg_dump --format=custom`) as `database.dump`. It holds every table: records, relationships, mentions, proposals, annotations and their decisions, accounts, tokens, sessions, settings, the catalogs and their sources.
3. **The images** — every object of the asset bucket, in lexical order of its keys, under its own key (`assets/<id>/original`, `assets/<id>/thumbnail.webp`). They are streamed: the bytes of an image pass through the application once, from the asset bucket into the archive. An image deleted from the instance is in the archives taken before its deletion.
4. **The completion marker** — an empty `<stamp>.ok` beside the archive, written once it is whole in the store. **An archive is a backup only once its marker stands beside it**: the retention and the scheduled restore below never count one without it.
5. **The cleanup — a scheduled run only**: the images deleted before the run began are destroyed from the trash area (see below), and the scheduled archives beyond the retention are deleted with their markers.

Nothing is destroyed before the marker. A run that fails earlier leaves the previous backups and the trash area exactly as they were. A scheduled run says why in the last run's outcome; a backup on demand writes the reason into a `<stamp>.ko` beside the archive it did not finish, and the administration shows it.

The dump is the one thing that touches the container's disk: a tar header carries the size of its entry, and a dump's size is known only once `pg_dump` has run. The dump is written to a temporary directory of the container, read into the archive, and removed — whatever the way the run ends. The images never touch the disk.

### The trash area

While a bucket is configured, deleting an image does not destroy its files at once: a backup may be running, and its dump may still reference them. Each file is moved to `trash/<key>` in the asset bucket, then destroyed by the first **scheduled** run that begins after the deletion and completes — so no dump references a file that no longer exists. The gateway stops serving the image the moment it is deleted. The details are in `docs/assets.md`.

In an archive, a trashed file is an entry under the key it was trashed from, never under a trash name: a restored record finds its image.

The backup store is reached with the same endpoint and credentials as the images (`S3_ENDPOINT`, `S3_REGION`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`), in a bucket of its own. The bucket is created on first use.

## Configuration

Four variables, in `.env`:

| Variable | Default | Meaning |
|---|---|---|
| `BACKUP_S3_BUCKET` | *(empty)* | The bucket on the backup store. **Empty: no backup at all — neither the schedule nor the backups on demand.** |
| `BACKUP_S3_PREFIX` | `dm-assistant` | The root of the layout inside the bucket. Two instances can share a bucket with different prefixes. |
| `BACKUP_CRON` | `0 3 * * *` | When the scheduled run starts: a five-field cron expression, in the container's time zone (UTC unless `TZ` is set). |
| `BACKUP_KEEP` | `14` | How many scheduled archives are kept. `0` keeps every one. The backups on demand are not counted. |

**What it costs.** Every archive holds every image. The scheduled backups take `BACKUP_KEEP` times the size of the database plus the images; each backup on demand adds one more of the same, for as long as it is kept. An instance with 2 GB of images and the default retention holds about 28 GB on its backup store before the first backup on demand.

With no bucket the application starts normally and the administration says that backups are not configured. The local development stack (`docker-compose-local.yml`) defaults the bucket to `dm-assistant-backups`, on its own MinIO, so both kinds run there too.

**Admin → Backups** shows whether backups are configured; the date, the outcome and the reason of the last scheduled run; the schedule and the retention — read-only, the times being the operator's. Below, the backups on demand: the **Back up now** action (at most 3 an hour, and never while a backup runs, whichever its kind), then the list with the date, the size, the state and the reason of a failure of each, and for a ready one **Download** and **Delete**. The page reads itself again while a backup runs, until it is over. The scheduled runs are also in the application's log.

**A download through a reverse proxy.** The archive is served as soon as it is asked for — its headers go out at the first byte, the archive being already whole on the store — and then streamed. A large archive on a slow link takes longer than the default read timeout of many proxies: raise it on the `/api/admin/backups/manual/` location (nginx `proxy_read_timeout`, Caddy `transport http { read_timeout … }`) to the time the largest archive needs on your link. Downloads are limited to 10 an hour per account.

## Restoring

A restore brings back one archive: its database and its images, together. It is done in four steps, on the instance: stop the application, restore the database into an **empty** one, put the images back, start.

Throughout, `<store>` is the S3 endpoint, and the AWS CLI reads its credentials from `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` (the values of `S3_ACCESS_KEY` / `S3_SECRET_KEY`).

```bash
export AWS_ACCESS_KEY_ID=… AWS_SECRET_ACCESS_KEY=…
STORE=https://your-store.example
BACKUPS=my-backups          # BACKUP_S3_BUCKET
PREFIX=dm-assistant         # BACKUP_S3_PREFIX
ASSETS=dm-assistant         # S3_BUCKET
```

### 1. Choose the archive

Either a backup on demand downloaded from **Admin → Backups** — the file the browser saved, `dm-assistant-<stamp>.tar` — or the newest marked scheduled archive on the store.

List what the store holds:

```bash
aws --endpoint-url "$STORE" s3 ls "s3://$BACKUPS/$PREFIX/scheduled/"
```

Take the **newest stamp that has both** `<stamp>.tar` and `<stamp>.ok`. A newer archive without its `.ok` is a run that failed, and is not a backup. This is the rule the application applies (`BackupsService.selectLatestBackup()`), and the one the restore test exercises.

```bash
STAMP=20261226T030000000Z    # the newest stamp with a marker
aws --endpoint-url "$STORE" s3 cp "s3://$BACKUPS/$PREFIX/scheduled/$STAMP.tar" ./backup.tar
```

Extract it into a directory of its own:

```bash
mkdir restore && tar -xf backup.tar -C restore
```

It must hold `manifest.json`, `database.dump` and the `assets/` tree. `manifest.json` says when the backup was taken and which schema it had: keep it with a restore. `database.dump` must start with `PGDMP`. To check it is a dump `pg_restore` accepts:

```bash
docker compose -f docker-compose.yml -f docker-compose-local.yml exec -T postgres pg_restore --list < restore/database.dump | head
```

### 2. Restore the database, into an empty one

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:6c7aa17b5225fae7e8bbb89f67aa34574ef6427cad7ccc793e1c137e549a0db6 -->

A dump brings its schema as well as its data: restoring into a database that still has its tables fails on each one. The database is dropped and created again first.

Run the block from the Compose project directory. It checks the database user and name inside the running Postgres container before stopping the app, so the variables do not need to be exported from `.env`. If any command fails, stop here and correct the error before continuing.

```bash
(
  set -eu
  compose() { docker compose -f docker-compose.yml -f docker-compose-local.yml "$@"; }

  compose exec -T postgres sh -eu -c '
    : "${POSTGRES_USER:?POSTGRES_USER must be set}" "${POSTGRES_DB:?POSTGRES_DB must be set}"
    psql -X -U "$POSTGRES_USER" -d postgres -c "SELECT 1"
  '
  compose stop app

  compose exec -T postgres sh -eu -c '
    psql -X -v ON_ERROR_STOP=1 -v target="$POSTGRES_DB" -U "$POSTGRES_USER" -d postgres
  ' <<'SQL'
DROP DATABASE IF EXISTS :"target" WITH (FORCE);
CREATE DATABASE :"target";
SQL

  compose exec -T postgres sh -eu -c '
    pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --no-privileges
  ' < restore/database.dump
)
```

`pg_restore` exits 0 only when it restored everything: a non-zero status means the database is not what the dump holds. `--no-owner --no-privileges` makes the objects those of the account restoring, as the test runs it. The block can be run again from the start after a failure: the drop tolerates a database that is already gone.

<!-- /coderabbit-ai-generated:v1 -->

### 3. Put the images back

The archive's `assets/` holds every image the database references, under the key the database references. Copy it to the asset bucket, and nothing else:

```bash
aws --endpoint-url "$STORE" s3 sync restore/assets/ "s3://$ASSETS/assets/"
```

No `--delete`: the sync adds and overwrites, and never removes an object the asset bucket still holds. It puts back an image deleted after the backup was taken, under its key; the objects of the trash area are not in the archive, and stay where they are.

### 4. Start and check

```bash
docker compose -f docker-compose.yml -f docker-compose-local.yml up -d app
```

The application applies its pending migrations at startup, so a backup older than the current schema restores as well: the restored instance starts on its own. A backup taken on a **newer** schema does not: restore it on an image of at least that version.

Check, in the application:

- the accounts sign in with their passwords;
- a record that shows an image shows it — one deleted after the backup was taken included;
- the review page lists the same proposals and annotations, with their decisions;
- **Admin → Backups** reads the last run that preceded the backup.

Then resume the schedule: the next run backs up the restored instance.

### Carrying the world to another environment

A backup on demand is made for this: take it on the source instance, download it, and restore it on the target with the four steps above — into the target's empty database and the target's asset bucket. An account that is in the archive signs in there with its password from the source. The list of the backups on demand is *not* in an archive: the target starts with an empty one.

### Restoring a single image or record

An archive is never rewritten: an image deleted by mistake is under its key in every archive that predates its deletion, and a record is in the newest one that predates its loss. Restoring one of them by hand is a matter of extracting that object from the archive, or of restoring that archive on a scratch stack and copying the row.

## The monthly drill

A backup is worth what its last restore proved. Once a month:

1. Restore the newest marked scheduled archive into a **scratch stack** — another machine, another compose project, anything but the live instance — with the steps above.
2. Check the four points of step 4.
3. Write the date in your calendar entry for the next drill.

The automated test runs the same round trip on every change to the backup code; the drill is what proves *your* store, *your* credentials and *your* procedure.

## What an archive contains — and what it does not bring back

- An archive holds **password hashes** (argon2id) and **token hashes** (SHA-256) — never a plaintext password, never a token secret. It holds every record, note and private text of the world, and every image. Treat an archive, and the backup store, as you treat the database itself: the application does not encrypt them, the store's encryption and access policy are yours to set.
- A downloaded archive (`Admin → Backups`) lands wherever the browser saves: do not leave it in a downloads folder.
- A restore brings back the instance **as it stood at the backup**. Everything written since is lost: that is the distance a daily schedule puts between a problem and its loss.
- An image deleted while no backup bucket was configured was destroyed at once, and no backup holds it.
- The MCP token secrets live only in the harnesses: a restored instance keeps the token *hashes*, so the harnesses keep working with the secrets they hold.
- A backup on demand taken before an upgrade, to undo it, is worth only as long as it is kept: nothing prunes it, and nothing prevents its deletion either.

## When something went wrong

**Admin → Backups says the last run failed.** The reason is shown beside the date, and in the application's log. Nothing was destroyed: the previous backups are intact. The most common causes are a store that cannot be reached (endpoint, credentials) and a bucket the credentials may not write to.

**A backup on demand shows *Failed*.** Its reason is shown beside its date. It cannot be downloaded — there is no whole archive to serve — but it can be **deleted**, which removes its record and whatever it left on the store. Left there, it costs only space. A row whose reason is "interrupted" is a run a restart of the application killed.

**An archive without its marker is on the store.** A run failed before its marker. It is not a backup: the application never selects it, and the next complete scheduled run deletes it.

**The last run completed, but a cleanup step failed.** The backup is complete — it is a backup. What failed is the destruction of trashed images or of surplus archives; the next complete run does it again. The space comes back by itself.

**Backups are not configured.** Set `BACKUP_S3_BUCKET` in `.env` and restart the application. Until then nothing is backed up, **Back up now** is disabled, and deleting an image destroys it at once.

## The previous layout

Before the backups on demand, a scheduled run wrote a dump to `<prefix>/db/<stamp>.dump` and copied each image once to `<prefix>/assets/`, and the administration offered a database-only download. Both are gone: an archive is the only backup. A store that still holds that layout keeps it as it is — the application neither lists, restores nor prunes it. Its restore procedure is the one of the version that wrote it (the `docs/backup-restore.md` of that version); its pieces can also be handled as an archive's: the dump is what `database.dump` is, its `assets/` prefix what the archive's `assets/` tree is.
