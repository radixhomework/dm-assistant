Implementation rounds — one branch per round, merged to main at round end (the P3 convention): **R1** `feat/assets-gateway` = groups 1–6 · **R2** `feat/record-asset-references` = groups 7–12. Each round keeps main deployable; the change is archived after R2.

## 1. Configuration and dev stack (R1)

- [x] 1.1 Add `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` to `envSchema` in `packages/schemas` with development defaults — unit tests: defaults applied, an empty `S3_BUCKET` or `S3_ENDPOINT` rejected with the offending variable named
- [x] 1.2 Add a `minio` service to `docker-compose.yml` on the internal network with no published port, and pass the storage variables to `app` naming `minio` as host — verify `docker compose config` shows no host port for `minio` and the app's `S3_ENDPOINT` uses `http://minio:9000`
- [x] 1.3 Document every new variable in `.env.example`; add `node_modules` prerequisites of `sharp` to the Docker build if needed — verify the image builds and `node -e "require('sharp')"` succeeds inside the runtime container
- [x] 1.4 Add a `minio` service container to `.github/workflows/ci.yml` (pinned tag) and expose its endpoint to the tests — verify the gateway specs run (not skipped) in the CI log

## 2. Database (R1)

- [x] 2.1 Drizzle migration creating `assets` (ARCHITECTURE §5 shape + `file_name`, `width`, `height`, `uploaded_by`) and `asset_references` (`entity_id` ON DELETE CASCADE, `asset_id` ON DELETE RESTRICT, composite primary key); the maximum upload size is a `settings` key, no migration needed — migration spec on the fresh CI database pinning columns, the two FK actions and the primary key
- [x] 2.2 Add both tables to `resetTables()` in `app/src/testing/test-db.ts` — verify a spec seeding an asset starts from an empty table

## 3. Storage service (R1)

- [x] 3.1 Storage client provider in the `assets` module (`@aws-sdk/client-s3`, path style, custom endpoint, shared keep-alive agent), bucket ensured lazily (`HeadBucket` → `CreateBucket`) — integration spec against the test MinIO: a missing bucket is created on first use and the second call does not recreate it
- [x] 3.2 `putObject(id, stream, contentLength)` streaming the body to `assets/<id>/original` — integration spec: a 12 MB buffer uploaded through a `Readable` equals the stored object byte-for-byte and the process RSS growth stays below the buffer size
- [x] 3.3 `getObject`, `deleteObject` and reference-count helpers — integration specs: round-trip equality, a deleted object answers not-found, delete of a missing key is a no-op

## 4. Maximum upload size setting (R1)

- [x] 4.1 Add the maximum upload size (MB, integer 1–4096) to the settings schema, service and admin settings endpoint, defaulting to 50 MB when no row exists and falling back to the default on an invalid stored value — service tests: default, round trip of an edited value, rejection of 0 / `abc` / 5000, fallback on a corrupt row
- [x] 4.2 Add the field to the admin Instance tab with its label and unit in both i18n catalogs — component tests: the current value is shown, saving sends it, a validation error is displayed

## 5. Asset gateway (R1)

- [x] 5.1 Switch `main.ts` to `bodyParser: false` and register `express.json` / `express.urlencoded` behind a predicate skipping `/api/assets/*` — verify existing JSON endpoints and multer imports pass their specs unchanged and that an `application/json` PUT to the asset route reaches the controller with the body stream unconsumed
- [x] 5.2 `PUT /api/assets/:id/:fileName`: UUID and file-name validation (409 `asset_id_taken`, 400 `asset_id_invalid`), a declared `Content-Length` above the instance's maximum upload size refused before any transfer (413 `asset_too_large`), session auth — controller and integration specs for each refusal, plus an unauthenticated upload rejected
- [x] 5.3 Byte counting during the transfer: a chunked body crossing the maximum upload size aborts the stream, deletes the partial object and answers 413; a limit lowered in the admin panel applies to the next upload without restart — integration specs with a small stored setting asserting no object remains and that the new limit is honored
- [x] 5.4 Verification pass on the stored object: read-back through sharp `metadata()` (type from bytes, dimensions, 100 MP limit), refusal deletes the object (415 `asset_type_unsupported`) — integration specs: a JPEG declared `image/png` is stored as `image/jpeg`; an SVG named `.png` is refused with no object left; a 150 MP image is refused
- [x] 5.5 Thumbnail generation from the read-back stream (fit 1024 × 1024, no enlargement, WebP q80, first page), row inserted only after both objects exist — integration specs: 4000 × 2000 → 1024 × 512 WebP; 300 × 300 → 300 × 300; a forced thumbnail failure leaves no row and no object
- [x] 5.6 `GET /api/assets/:id` and `GET /api/assets/:id/thumbnail`: stream to the response with the exact content type, `X-Content-Type-Options: nosniff`, `Content-Disposition: inline` with the sanitized file name, `Cache-Control: private, max-age=31536000, immutable`, S3 `ETag`, `If-None-Match` → 304, 404 on unknown id, session auth — controller and integration specs for each header, the 304 and both refusals
- [x] 5.7 `GET /api/assets` listing: newest first, paged, with dimensions and reference counts — controller spec for ordering and page parameters, integration spec for the reference counts
- [x] 5.8 `DELETE /api/assets/:id`: a referenced asset answers 409 `asset_in_use` with `{ records: [{ slug, title }] }`, an unreferenced one removes row, original and thumbnail (later GET → 404), a missing id answers 404 — service and controller specs for each case, plus a database spec proving the FK refuses deleting a referenced asset even without the service check
- [ ] 5.9 Rate-limit the upload route (throttler, same pattern as auth) — controller spec asserting the decorator is applied *(parked: the throttler guards are not wired in the application yet — wiring ThrottlerModule/ThrottlerGuard belongs to the P6 hardening change, see the PR review of 2026-12-06)*
- [x] 5.10 R1 untracked-reference guard (PR review of 2026-12-06, strengthened after the bypass findings): targetsAssetGateway resolves values like the renderer would (dot segments, angle brackets, percent-encoding, absolute URLs) and assetReferenceSchema plus the prose image-destination check refuse everything landing on the gateway until reference tracking ships — no record of the R1 window can hold a dangling reference — service tests for the asset field, the prose image and the still-legal link/URL cases

## 6. Error codes, documentation and R1 acceptance

- [x] 6.1 Add `asset_id_invalid`, `asset_id_taken`, `asset_too_large`, `asset_type_unsupported`, `asset_not_found`, `asset_in_use` to `errorCodes` — verify the list's unit test covers the new codes
- [x] 6.2 Write `docs/assets.md`: endpoints with example requests and responses, the reference form, the maximum-upload-size setting, the operator setup (dev compose MinIO, production S3 variables, proxy body limit ≥ the instance setting) — verify the documented upload/download examples succeed against the dev stack
- [x] 6.3 Update `ARCHITECTURE.md`: §5 `assets` shape and the new `asset_references` table, §6 (whitelist = PNG/JPEG/WebP, "map sources" parked; delete = refused while referenced; reference tracking; maximum size as an instance setting), §9 (MinIO in the dev compose, production on an externally hosted S3), and move "map sources" to the parking lot list — verify a grep of §6 no longer promises map sources
- [x] 6.4 On the dev stack, upload a map with `curl -X PUT --data-binary @map.png` using a session cookie, then `GET` it twice (200 then 304) and `DELETE` it; lower the maximum upload size from the admin panel and verify a larger upload is refused — record the observed status codes and headers in the pull request; automated where the harness allows, manual checklist otherwise

## 7. Reference form and tracking (R2)

- [x] 7.1 Make `assetReferenceSchema` match the exact `/api/assets/<uuid>` form — schema tests: the path accepted, an external URL and a malformed path rejected with the field named
- [x] 7.2 Export `assetFieldKeys` from `packages/schemas` and `parseAssetReferences(fields)` from the app's assets module (relocated at PR review of 2026-12-10 to read prose through the editor's own Markdown parser): asset-typed field values plus image destinations in prose (with or without a title), reporting foreign destinations separately — unit tests: an illustration and a prose image both found, duplicates collapsed, an external image destination reported, a `/api/assets/<not-a-uuid>` path reported, a plain link ignored, image-like text inside code ignored
- [x] 7.3 Enforce it in `EntitiesService` on create and update: a foreign image destination in a prose field refuses the save (`fields_invalid`, field named); `replaceAssetReferences` (same transaction as mentions, delete-then-insert) — service tests: illustration + prose image tracked, the same asset twice tracked once, removing the illustration releases the asset, an update without changes keeps the set, an external image in prose refused
- [x] 7.4 Existence check on save: an unknown asset id refuses the save with `asset_not_found` and leaves the stored record unchanged — service test
- [x] 7.5 Record deletion removes its reference rows (cascade) and makes a sole-referenced asset deletable — service test
- [x] 7.6 Untracked-reference sweep at R2 deployment (PR review of 2026-12-06): one-off verification over every stored record through parseAssetReferences — with the R1 guard nothing can predate tracking, so the sweep must find zero rows to create; if any exist (guard bypassed by an export/import or a manual write), backfill them and report — integration test on a seeded record

## 8. API client and asset manager (R2)

- [x] 8.1 Typed client functions in `app-web/src/api/assets.ts`: list, delete, upload (XMLHttpRequest with progress, error codes mapped to `ApiError`), asset and thumbnail URL helpers — unit tests for URL building and error mapping
- [x] 8.2 `AssetManager` dialog through the impeccable skills: paged thumbnail grid newest first, upload control accepting `.png,.jpg,.jpeg,.webp`, progress, translated errors, cancel, per-asset delete with confirmation; a completed upload puts the new asset at the top, already chosen — component tests for listing order, reuse by activation, upload success with auto-selection and insertion, unsaved edits untouched, each error message, and the delete flow (confirmed, cancelled, in-use refusal listing the records)
- [x] 8.3 `AssetField` for the `asset` field kind replacing the text input (thumbnail preview, remove, choose) wired into `record-form-fields.tsx` — component tests: choosing stores the path, choosing again replaces it, removing clears it

## 9. Editor and reading view (R2)

- [x] 9.1 `ProseEditor` gains `onPickImage`; the image button awaits it and inserts `setImage({ src, alt })` at the caret with the file name without extension as alt; `window.prompt` for images is removed — component tests: the chosen asset is inserted, an uploaded asset is inserted, cancelling inserts nothing, no prompt is shown
- [x] 9.2 Reading-view markdown rendering: every image uses the thumbnail as `src` and is activatable; an image whose thumbnail fails to load shows its alternative text and is inert — component tests for the three cases
- [x] 9.3 `IllustrationBanner` shows the thumbnail and is activatable; no banner when the field is empty — component tests
- [x] 9.4 Rewrite the round-trip corpus fixture `images.md` with asset paths (block and inline, with titles) and add a composite carrying an asset image — verify the round-trip suite passes with an empty diff on it
- [x] 9.5 i18n: every new label and error message in `en.json` and `fr.json` — verify the parity test passes and a grep finds each new key in both catalogs

## 10. Scaled viewer (R2)

- [x] 10.1 `ImageViewer` dialog through the impeccable skills: original scaled to fit the viewport, natural-size toggle, close button, Escape and backdrop closing, focus returned to the triggering control, loading state — component tests for open, scaled/natural toggle, Escape, backdrop and focus return
- [x] 10.2 Wire the viewer into `IllustrationBanner` and reading-view prose images — component tests: activating an image opens the viewer with the original path

## 11. Reference counts and documentation (R2)

- [x] 11.1 Asset reference counts returned by the listing are correct after saves and record deletions — integration test: upload → reference from two records → count 2 → delete one record → count 1
- [x] 11.2 Update `docs/assets.md` with the reference form, the refusal of external images, the tracking rules and the deletion guard — verify the documented save example is tracked as described

## 12. R2 acceptance

- [x] 12.1 Through the PWA on the dev stack: upload a map from the Illustration manager of a Place record, save, open the sheet, activate the illustration, close the viewer; reuse the same map from the manager in a Scene's running notes; try to delete the map from the manager — verify the deletion is refused naming both records, then remove both references and verify the deletion succeeds; save a prose field holding an external image and verify it is refused — automated where the harness allows, manual checklist otherwise
- [x] 12.2 Run the full round-trip suite and the i18n parity test on the finished round — verify both pass
