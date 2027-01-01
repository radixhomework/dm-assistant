# Backups and restore

The application backs itself up: every day it dumps its database and copies every image to a store outside the instance, and an administrator can download a database dump at any time. This page is the operator's: what is kept, where, how to configure it, and how to bring it all back.

The mechanism is proven by a test, not only by this page: `app/src/backups/restore.integration.spec.ts` writes a world, backs it up, wipes the database and the images, restores them with the commands below, and compares. Run it after any change here.

## What is backed up, and where

One run, every day at the configured time, in this order:

1. **The database** — a complete dump (`pg_dump --format=custom`), streamed to the backup store as `<prefix>/db/<UTC timestamp>.dump`. It holds every table: records, relationships, mentions, proposals, annotations and their decisions, accounts, tokens, sessions, settings, the catalogs and their sources.
2. **The images** — every object of the asset bucket that the backup store does not hold yet is copied to `<prefix>/assets/`, under its own key (`assets/<id>/original`, `assets/<id>/thumbnail.webp`). The store does the copying; the bytes never pass through the application. An image deleted from the instance stays in the backup store: a dump taken before the deletion still references it.
3. **The completion marker** — an empty `<prefix>/db/<UTC timestamp>.ok` beside the dump, written once both succeeded. **A dump is a backup only once its marker stands beside it**: the retention and the restore below never count a dump without one.
4. **The cleanup** — only now, after the marker: the images deleted before the run began are destroyed from the trash area (see below), and the dumps beyond the retention are deleted with their markers.

Nothing is destroyed before the marker. A run that fails earlier leaves the previous backups and the trash area exactly as they were, and says why in the last run's outcome.

The backup store is reached with the same endpoint and credentials as the images (`S3_ENDPOINT`, `S3_REGION`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`), in a bucket of its own. The bucket is created on first use.

### The trash area

While a bucket is configured, deleting an image does not destroy its files at once: a backup may be running, and its dump may still reference them. Each file is moved to `trash/<key>` in the asset bucket, then destroyed by the first run that begins after the deletion and completes — so no dump references a file that no longer exists. The gateway stops serving the image the moment it is deleted. The details are in `docs/assets.md`.

In the backup store, a trashed file is held under the key it was trashed from, never under a trash name: a restored record finds its image.

## Configuration

Four variables, in `.env`:

| Variable | Default | Meaning |
|---|---|---|
| `BACKUP_S3_BUCKET` | *(empty)* | The bucket on the backup store. **Empty: the scheduled backup is off.** |
| `BACKUP_S3_PREFIX` | `dm-assistant` | The root of the layout inside the bucket. Two instances can share a bucket with different prefixes. |
| `BACKUP_CRON` | `0 3 * * *` | When the run starts: a five-field cron expression, in the container's time zone (UTC unless `TZ` is set). |
| `BACKUP_KEEP` | `14` | How many database dumps are kept. `0` keeps every one. |

With no bucket the application starts normally and the administration says that backups are not configured; the manual download still works. The local development stack (`docker-compose-local.yml`) defaults the bucket to `dm-assistant-backups`, on its own MinIO, so the schedule runs there too.

An administrator sees whether backups are configured, and the date, the outcome and the reason of the last run, in **Admin → Backups**. The same information is in the application's log at each run.

## Restoring

A restore brings back a database dump and the images. It is done in three steps, on the instance: stop the application, restore the database into an **empty** one, put the images back, start.

Throughout, `<store>` is the S3 endpoint, and the AWS CLI reads its credentials from `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` (the values of `S3_ACCESS_KEY` / `S3_SECRET_KEY`).

```bash
export AWS_ACCESS_KEY_ID=… AWS_SECRET_ACCESS_KEY=…
STORE=https://your-store.example
BACKUPS=my-backups          # BACKUP_S3_BUCKET
PREFIX=dm-assistant         # BACKUP_S3_PREFIX
ASSETS=dm-assistant         # S3_BUCKET
```

### 1. Choose the dump

Either a dump downloaded from **Admin → Backups → Download a database dump** — or the newest marked one on the store.

List what the store holds:

```bash
aws --endpoint-url "$STORE" s3 ls "s3://$BACKUPS/$PREFIX/db/"
```

Take the **newest timestamp that has both** `<timestamp>.dump` and `<timestamp>.ok`. A newer dump without its `.ok` is a run that failed — the mirror or the dump itself did not complete — and is not a backup. This is the rule the application applies (`BackupsService.selectLatestBackup()`), and the one the restore test exercises.

```bash
STAMP=20261226T202800006Z    # the newest timestamp with a marker
aws --endpoint-url "$STORE" s3 cp "s3://$BACKUPS/$PREFIX/db/$STAMP.dump" ./restore.dump
```

The file must start with `PGDMP`. To check it is a dump `pg_restore` accepts:

```bash
docker compose -f docker-compose.yml -f docker-compose-local.yml exec -T postgres pg_restore --list < restore.dump | head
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
  ' < restore.dump
)
```

`pg_restore` exits 0 only when it restored everything: a non-zero status means the database is not what the dump holds. `--no-owner --no-privileges` makes the objects those of the account restoring, as the test runs it. The block can be run again from the start after a failure: the drop tolerates a database that is already gone.

<!-- /coderabbit-ai-generated:v1 -->

### 3. Put the images back

The backup store's `<prefix>/assets/` holds every image the database can reference, under the key the database references. Copy it to the asset bucket, and nothing else:

```bash
aws --endpoint-url "$STORE" s3 sync "s3://$BACKUPS/$PREFIX/assets/" "s3://$ASSETS/"
```

No `--delete`: the sync adds and overwrites, and never removes an object the asset bucket still holds.

### 4. Start and check

```bash
docker compose -f docker-compose.yml -f docker-compose-local.yml up -d app
```

The application applies its pending migrations at startup, so a dump older than the current schema restores as well: the restored instance starts on its own.

Check, in the application:

- the accounts sign in with their passwords;
- a record that shows an image shows it — one deleted after the dump was taken included;
- the review page lists the same proposals and annotations, with their decisions;
- **Admin → Backups** reads the last run that preceded the dump.

Then resume the schedule: the next run backs up the restored instance.

### Restoring a single image or record

The mirror is never pruned: an image deleted by mistake is under its key in `s3://$BACKUPS/$PREFIX/assets/`, whatever became of it since, and a record is in the newest dump that predates its loss. Restoring one of them by hand is a matter of copying that object, or of restoring that dump on a scratch stack and copying the row.

## The monthly drill

A backup is worth what its last restore proved. Once a month:

1. Restore the newest marked dump and the images into a **scratch stack** — another machine, another compose project, anything but the live instance — with the steps above.
2. Check the four points of step 4.
3. Write the date in your calendar entry for the next drill.

The automated test runs the same round trip on every change to the backup code; the drill is what proves *your* store, *your* credentials and *your* procedure.

## What a dump contains — and what it does not bring back

- A dump holds **password hashes** (argon2id) and **token hashes** (SHA-256) — never a plaintext password, never a token secret. It holds every record, note and private text of the world. Treat a dump, and the backup store, as you treat the database itself: the application does not encrypt them, the store's encryption and access policy are yours to set.
- A downloaded dump (`Admin → Backups`) lands wherever the browser saves: do not leave it in a downloads folder.
- A restore brings back the instance **as it stood at the dump**. Everything written since is lost: that is the distance a daily schedule puts between a problem and its loss.
- A dump does not contain the images: without step 3 the records reference images that are not there.
- An image deleted while no backup bucket was configured was destroyed at once, and no backup holds it.
- The MCP token secrets live only in the harnesses: a restored instance keeps the token *hashes*, so the harnesses keep working with the secrets they hold.

## When something went wrong

**Admin → Backups says the last run failed.** The reason is shown beside the date, and in the application's log. Nothing was destroyed: the previous backups are intact. The most common causes are a store that cannot be reached (endpoint, credentials) and a bucket the credentials may not write to.

**A dump without its marker is on the store.** A run failed between its dump and its mirror. It is not a backup; the next complete run deletes it.

**The last run completed, but a cleanup step failed.** The backup is complete — it is a backup. What failed is the destruction of trashed images or of surplus dumps; the next complete run does it again. The space comes back by itself.

**Backups are not configured.** Set `BACKUP_S3_BUCKET` in `.env` and restart the application. Until then nothing is backed up, and deleting an image destroys it at once.
