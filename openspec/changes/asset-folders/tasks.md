Implementation rounds — one branch per round, merged to main at round end (the P3/R2 convention): **R1** `feat/asset-folders-backend` = groups 1–4 · **R2** `feat/asset-folders-ui` = groups 5–8. Each round keeps main deployable; the change is archived after R2. Prerequisite: the `assets` change (record-asset-references round) is synced/archived before this change (design D7).

## 1. Database (R1)

- [x] 1.1 Drizzle migration creating `folders` (uuid pk, unique case-insensitive trimmed name, created_at) and `assets.folder_id` (nullable, ON DELETE SET NULL, index) — migration spec on the fresh CI database pinning the unique constraint, the FK action and the nullability
- [x] 1.2 Add `folders` to `resetTables()` in `app/src/testing/test-db.ts` — verify a spec seeding a folder starts from an empty table

## 2. Folder endpoints (R1)

- [x] 2.1 Folder service + controller: `POST /api/folders`, `PATCH /api/folders/:id` (rename), `DELETE /api/folders/:id` (assets returned to uncategorized, answer carries the moved count), `GET /api/folders` (with per-folder asset counts), session auth — service tests for create/rename/delete/list, name normalization (trim + case-fold) and each refusal (`folder_name_taken`, `folder_name_invalid`, `folder_not_found`), controller specs for the statuses
- [x] 2.2 Add `folder_name_taken`, `folder_name_invalid`, `folder_not_found` to `errorCodes` — verify the list's unit test covers the new codes

## 3. Asset listing and upload folder (R1)

- [x] 3.1 `GET /api/assets` carries `folder: { id, name } | null` per asset and accepts `?folder=<id>` and `?folder=none` — controller spec for the filter values, integration spec for the carried folder
- [x] 3.2 `PUT /api/assets/:id/:fileName?folder=<id>`: the folder is validated before the transfer starts (unknown id answers `folder_not_found` with no object stored) and the created row lands in the folder — controller and integration specs (valid folder, unknown folder, no parameter), plus a moved-asset spec for `PATCH /api/assets/:id` accepting `{ folderId: string | null }` and refusing a non-folder field
- [x] 3.3 Moving an asset never touches its references: upload → reference from a record → move → the reference row and the record's rendering path are unchanged — integration test

## 4. Documentation and R1 acceptance (R1)

- [x] 4.1 Update `docs/assets.md` with the folder endpoints, the upload `folder` parameter, the move endpoint and the keep-assets deletion semantics — verify the documented create/move/delete examples succeed against the dev stack
- [x] 4.2 Update `ARCHITECTURE.md` §5 (`folders` table, `assets.folder_id`) and §6 (folder = metadata, path unchanged) — verify a grep of §6 still promises "delete = refused while referenced" and now documents the folder behaviour

## 5. Shared manager surface (R2)

- [x] 5.1 Typed client functions in `app-web/src/api/folders.ts` (list with counts, create, rename, delete, move-asset) — unit tests for URL building and error mapping (`ApiError` codes)
- [x] 5.2 `AssetManager` gains the folder panel (all assets / per folder with counts / uncategorized), folder CRUD controls and per-asset move, in both dialog and page variants — component tests: filtering by folder, creating, renaming, deleting a folder keeps its assets listed as uncategorized, moving an asset updates its folder chip
- [x] 5.3 Upload flow per the modified spec: a completed upload lands at the top of the current view **and the manager stays open**; choosing remains an explicit activation that closes the dialog — rewrite the R2 component tests (upload keeps open, upload passes the selected folder, choosing still closes), keeping the unsaved-edits-preserved test green

## 6. Standalone page and header entry (R2)

- [x] 6.1 `/assets` route hosting the manager in its page variant (no choosing action), designed through the impeccable skills on the inherited theme — component tests: the page lists, uploads (folder goes to uncategorized), moves and deletes without any choosing affordance
- [x] 6.2 Header icon next to the existing quick links navigating to `/assets` (i18n label fr/en) — component test: the icon is rendered on every page and navigates

## 7. i18n and error translations (R2)

- [x] 7.1 Every new label, empty state and error message (`folder_name_taken`, `folder_name_invalid`, `folder_not_found`) in `en.json` and `fr.json` — verify the parity test passes and a grep finds each new key in both catalogs

## 8. R2 acceptance

- [x] 8.1 Through the PWA on the dev stack: create "Maps" from the header page, upload a map into it, move one older asset in, open a Place record and verify its existing illustration still renders after the move, upload from the Illustration manager and verify the dialog stays open until an explicit choice — automated where the harness allows, manual checklist otherwise
- [x] 8.2 Run the full round-trip suite and the i18n parity test on the finished round — verify both pass

## 9. Manager ergonomics round (R3, on this branch)

- [x] 9.1 `PATCH /api/assets/:id` accepts the display rename `{ fileName }` (trimmed, non-empty, extension preserved on the stored name; path, objects and references untouched) — service tests: rename keeps the path and references, refuses empty, preserves the stored extension; the folders branch also ports the sweep reporting fixes of the PR13 review (RETURNING backfill counts, dangling ids reported)
- [x] 9.2 Tiles landing view in `AssetManagerBody`: folder tiles with counts, uncategorized tile, all-assets tile, back control — component tests: tiles shown on open, a tile opens its scope, back returns
- [x] 9.3 View action per asset opening the scaled viewer from the manager (dialog and page), without choosing or closing — component tests: the viewer opens with the original path, the manager stays open, no pick happens
- [x] 9.4 Rename action per asset (prefilled without extension, stored extension preserved) — component tests: renaming updates the displayed name, an empty name is refused
- [x] 9.5 Displayed names carry no extension anywhere in the manager — component test on the upload flow (the card shows "fresh", not "fresh.png")
- [x] 9.6 Port the PR13 review manager fixes into the tiles UI (failed-page retry, concurrent-load guard, delete reloads page 1, bounded scroll height, upload ownership)
