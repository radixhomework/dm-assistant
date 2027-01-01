# Assets

An asset is an image the DM uploaded: a map, an illustration. Assets live in an internal S3-compatible store and reach the browser only through the application's own gateway — the storage is never exposed and never named in a URL (ARCHITECTURE §1, single door).

## What is accepted

- **Formats**: PNG, JPEG and WebP. The type is read from the file's bytes, never from what the client declares; a file that is not a decodable image of one of these types is refused.
- **Size**: the instance's maximum upload size, 50 MB by default. An administrator changes it in **Admin > Instance** (*Maximum upload size*); the new value applies to the next upload, without a restart.
- **Pixels**: at most 100 megapixels per image.
- Every authenticated account can upload, list and delete assets.

## Endpoints

All endpoints require the session cookie and answer with a stable error code (`errors.<code>` in the UI catalogs).

| Method | Path | Role |
|---|---|---|
| `PUT` | `/api/assets/:id/:fileName` | Upload. The body is the file's raw bytes. |
| `GET` | `/api/assets/:id` | The original bytes. |
| `GET` | `/api/assets/:id/thumbnail` | The WebP thumbnail (longest edge ≤ 1024 px, never upscaled). |
| `GET` | `/api/assets?page=1&pageSize=60` | The library: newest first, with each asset's reference count and folder. |
| `GET` | `/api/assets?folder=<id>` / `?folder=none` | Filter by folder, or the uncategorized assets. |
| `PATCH` | `/api/assets/:id` | Move and/or rename an asset: `{ "folderId": "<uuid> or null" }`, `{ "fileName": "<display name>" }`, or both in one request - they land together or not at all. Metadata only, references keep resolving. A malformed body answers 400. |
| `DELETE` | `/api/assets/:id` | Delete an unreferenced asset. Its objects go to the trash area while backups are configured, and are destroyed otherwise (see below). |

### Folders

Flat, named groups for the library (asset-folders capability). Every authenticated account manages them, like assets.

| Method | Path | Role |
|---|---|---|
| `POST` | `/api/folders` | Create: `{ "name": "Maps" }` (trimmed, 1-80 chars, unique case-insensitively). |
| `GET` | `/api/folders` | The folders with their asset counts, name-sorted, plus the library's aggregate counts (`uncategorizedCount`, `totalCount`). |
| `PATCH` | `/api/folders/:id` | Rename: `{ "name": "Dungeon maps" }`. |
| `DELETE` | `/api/folders/:id` | Delete the folder only - its assets return to uncategorized, never deleted; the answer carries `{ "moved": <count> }`, the count of the assets this deletion uncategorized. |

Error codes: `folder_name_taken` (duplicate, case-insensitive), `folder_name_invalid` (name missing, blank or beyond 80 characters), `folder_not_found` (unknown id, or one that is not a folder id). A folder being deleted holds its row: a move into it waits, then fails with `folder_not_found`.

The upload accepts an optional destination: `PUT /api/assets/:id/:fileName?folder=<id>` - an unknown folder id is refused (`folder_not_found`) **before any byte moves**, and the created asset lands in that folder. A folder deleted while the bytes travel is refused the same way, leaving neither an asset nor an object. Moving an asset (`PATCH /api/assets/:id`) never changes its gateway path `/api/assets/<id>`, so every record reference keeps resolving - the record sheets keep rendering the image without any edit.

`:id` is a UUID chosen by the client. It is never reused, not even for a deleted asset: uploading over an existing id is refused (`asset_id_taken`), and so is an upload under the id of a deleted asset whose files the trash area or the backup mirror still holds — a backup would otherwise restore the old image for the new one.

### Upload

```bash
ID=$(uuidgen)
curl -X PUT "http://localhost:3000/api/assets/$ID/north-realm.png" \
  -b "dm.sid=<session cookie>" \
  -H "Content-Type: image/png" \
  --data-binary @north-realm.png
```

```json
{
  "asset": {
    "id": "9a4f0c1e-2b3d-4e5f-8a6b-7c8d9e0f1a2b",
    "fileName": "north-realm.png",
    "contentType": "image/png",
    "size": 12582912,
    "width": 4000,
    "height": 2000,
    "uploadedAt": "2026-12-06T10:00:00.000Z",
    "path": "/api/assets/9a4f0c1e-2b3d-4e5f-8a6b-7c8d9e0f1a2b",
    "thumbnailPath": "/api/assets/9a4f0c1e-2b3d-4e5f-8a6b-7c8d9e0f1a2b/thumbnail",
    "referenceCount": 0
  }
}
```

Refusals:

| Status | Code | Meaning |
|---|---|---|
| 400 | `asset_id_invalid` | The id is not a UUID. |
| 409 | `asset_id_taken` | An asset exists under this id, or a deleted one's files are still in the trash area or the backup mirror. |
| 413 | `asset_too_large` | The upload exceeds the maximum upload size. |
| 415 | `asset_type_unsupported` | The bytes are not a decodable PNG, JPEG or WebP within the pixel limit. |

A refused upload leaves nothing behind: no object in the store, no asset record.

### Download

```bash
curl -b "dm.sid=<session cookie>" -D - -o north-realm.png \
  "http://localhost:3000/api/assets/$ID"
```

The answer carries the exact `Content-Type`, `X-Content-Type-Options: nosniff`, a `Content-Disposition: inline` with the file name, the store's `ETag` and `Cache-Control: private, max-age=31536000, immutable`. An asset is never rewritten, so the browser may keep it for a year; presenting the `ETag` in `If-None-Match` answers `304 Not Modified` without the bytes.

### Delete

Deleting an asset that records reference is refused:

```json
{ "code": "asset_in_use", "records": [{ "slug": "north-realm", "title": "North Realm" }] }
```

Remove the reference from each record first. The guarantee also lives in the database: `asset_references.asset_id` is `ON DELETE RESTRICT`.

### The trash area

While a backup bucket is configured (`BACKUP_S3_BUCKET`, see [backup-restore.md](backup-restore.md)), deleting an asset does not destroy its objects at once: a backup being taken at that moment may still reference them. Each object is copied server-side to the trash area of the asset bucket, then the original is deleted:

| Where | Keys | Served by the gateway |
|---|---|---|
| The asset's place | `assets/<id>/original`, `assets/<id>/thumbnail.webp` | Gone once the asset is deleted |
| The trash area | `trash/assets/<id>/original`, `trash/assets/<id>/thumbnail.webp` | Never: its row is gone, so `GET /api/assets/<id>` answers `asset_not_found` |

- **What goes there**: the two objects of every asset deleted while backups are configured. Nothing else ever lands under `trash/`.
- **When it is destroyed**: by a backup run that completes, for the objects trashed before its dump began. An asset deleted while a run is going waits for the next run. Nothing is destroyed before a run has written its completion marker, so an instance whose every run fails keeps its trash - and says why in the last run's outcome.
- **What an operator sees**: `trash/…` objects in the asset bucket between a deletion and the next complete backup, beside the live `assets/…` ones. The mirror of the backup store never holds a trash name: a trashed object is mirrored under the key it was trashed from.
- **When the store refuses**: the copies are made before the asset's row is deleted. A copy to the trash that fails leaves the asset as it was, row and objects, removes the copies the attempt had made, and the deletion answers `503` (`asset_storage_unavailable`) - the bytes are never dropped on the store's word, and the deletion can be asked for again. An original that resists its deletion stays beside its trash copy, and the coherence audit lists it as an object without a row.

The coherence audit leaves the trash area out of its cross-check: a deleted asset waiting there is neither an orphan nor a missing object.

Without a backup bucket, a deletion destroys the objects at once and no trash area is used: there is no backup to cover their loss.

## How an upload works

1. The body streams from the request to the store through a byte counter — the original is never held in memory. Crossing the size cap aborts the transfer and deletes the partial object.
2. The stored object is read back once and decoded with sharp: type, dimensions, decodability. This step holds one file at most, bounded by the size cap.
3. The thumbnail is produced and stored next to the original.
4. The asset record is written last.

A client that sends no `Content-Length` (browsers always send one) is spooled to a temporary file before step 1: S3 accepts a stream only against a known length.

## Referencing an asset from a record

An asset reference is the asset's path, `/api/assets/<id>`, stored as a plain string: the value of the Illustration field, or the destination of an image in a prose field (`![North Realm](/api/assets/<id>)`). This is the **only accepted image destination** — an external image is referenced by a link, never embedded:

- the Illustration field only accepts the exact `/api/assets/<uuid>` form (anything else answers `fields_invalid` naming the field);
- saving a prose field containing an image whose destination is not an asset path is refused the same way (`fields_invalid`, field named);
- a *link* to any destination stays fine — `[the tower](https://example.com/tower)` is not an image.

What counts as an image is what the editor's Markdown parser (CommonMark) says. Text inside code — a code span, a fenced or indented code block — is never an image, so the DM can document image syntax without being refused; an image is tracked wherever the editor shows it (a list, a quote, a table, a link label). An HTML `<img>` in its own block counts the same way and follows the same rule: an asset path is tracked, anything else is refused.

The record form and the editor's image action never type a path: both open the **asset manager** (library, upload with progress, delete), and the editor inserts the chosen asset at the caret with the file name as alt text.

### Tracking rules

On every save, the application recomputes the record's reference set from its fields — asset-typed values and prose image destinations — delete-then-insert into `asset_references`, in the same transaction as the mentions:

- the same asset referenced twice is stored once;
- removing the reference releases the asset;
- a save referencing an unknown asset id is refused (`asset_not_found`) and leaves the stored record unchanged;
- a deletion racing a save keeps those answers in either order: the save holds the assets it references, so a deletion that starts during the write waits for it, and one that landed first leaves the save refused (`asset_not_found`) — never a broken write;
- deleting a record removes its references (the rows cascade with the record).

### Deletion guard

An asset still referenced is not deletable — the service answers 409 with the referencing records, and `asset_references.asset_id` is `ON DELETE RESTRICT` at the database level. Remove the references (or delete the records) first. A reference that lands while a deletion is under way gets the same answer: the database's `RESTRICT` stops the deletion, and the service translates it into the 409.

## Deployment sweep

The R2 deployment runs a one-off **untracked-reference sweep**: over every stored record, the references parsed from the fields are compared with the tracked rows; a bypassed reference (an export/import, a manual write) is backfilled and reported, a record naming a missing asset is reported as an error. Run it after the migrated image is up, once per instance:

```bash
docker exec -w /repo/app <app container> node dist/assets/sweep.js
# Swept 128 records: 0 reference(s) backfilled, 0 dangling reference(s).
```

The command exits non-zero when it backfilled anything or found dangling references — check the output before considering the deployment complete. Nothing to report is the expected steady state: the save path tracks on every write.

Reading views show the thumbnail and open the **scaled viewer** (original fitted to the viewport, natural-size toggle); an image whose thumbnail cannot load shows its alternative text only.

## Operator setup

### Development

The deployment compose (`docker-compose.yml`) holds no object store: storage is an S3-compatible store configured outside it. For a developer machine, the `docker-compose-local.yml` override adds an internal MinIO (`minio` service, no published port):

```bash
docker compose -f docker-compose.yml -f docker-compose-local.yml up -d --build
```

The application reaches it as `http://minio:9000` with the credentials of `.env` (`S3_ACCESS_KEY`, `S3_SECRET_KEY`; `minioadmin` / `minioadmin` unless set). The MinIO project no longer publishes public images: the override pins the community build `bitnamilegacy/minio` by digest.

### Production

`docker-compose.yml` starts the app and Postgres only, and gives none of its variables a default — every one must be set in `.env` (`docker compose config` shows the resolved stack). Point the application at your own S3-compatible storage:

| Variable | Meaning | Application fallback |
|---|---|---|
| `S3_ENDPOINT` | The storage's endpoint | `http://localhost:9000` |
| `S3_REGION` | The signing region | `us-east-1` |
| `S3_BUCKET` | The bucket (created on first use) | `dm-assistant` |
| `S3_ACCESS_KEY` / `S3_SECRET_KEY` | Credentials | `minioadmin` / `minioadmin` |

The fallbacks are the application's own defaults for a machine running it outside the compose; the compose always passes the variables explicitly, so a deployment never runs on them.

The values are validated at startup (shape only — the storage need not be reachable). Set real credentials before exposing an instance. The reverse proxy's request body limit must be at least the instance's maximum upload size, and its timeouts sized for large uploads (ARCHITECTURE §9).

### Running the integration specs locally

The gateway specs (`app/src/assets/*.integration.spec.ts`) run against a real S3. CI provides a MinIO service container. Locally, start a throwaway MinIO and set `S3_TEST_ENDPOINT`:

```bash
docker run -d --name dm-test-minio -p 55900:9000 \
  -e MINIO_ROOT_USER=minioadmin -e MINIO_ROOT_PASSWORD=minioadmin \
  bitnamilegacy/minio@sha256:451fe6858cb770cc9d0e77ba811ce287420f781c7c1b806a386f6896471a349c

S3_TEST_ENDPOINT=http://localhost:55900 npm test -w app
```

Without `S3_TEST_ENDPOINT` the specs skip explicitly — they never silently pass.
