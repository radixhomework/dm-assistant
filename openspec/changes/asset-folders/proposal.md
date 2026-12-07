## Why

The asset manager is a flat list: once a DM uploads more than a handful of maps and illustrations, nothing can be organized, and organizing is only reachable from inside a record edit form. The DM asked to file images into folders, to open the library on its own screen from the header, and to keep uploading without losing the manager's context.

## What Changes

- **Asset folders** (DM request of 2026-12-07): flat, named folders the DM creates, renames and deletes from the asset manager; every asset is in at most one folder (or none). Moving an asset between folders only updates the asset's metadata — the gateway path `/api/assets/<uuid>` never changes, so every record reference keeps working across a move.
- **Standalone asset manager page** (`/assets`): the manager as a full page opened from a new header icon, offering the same library, upload and delete as the dialog plus folder organization (create, rename, delete, move assets by drag or action) — organizing without editing a record.
- **Upload keeps the manager open** (spec change): a completed upload no longer closes the manager nor auto-selects the asset. The new asset lands at the top of the current view; the DM explicitly activates an asset to choose it. In the standalone page there is no choosing at all — the page only organizes.
- **Listing follows folders**: the library listing gains the folder of each asset and filters by folder; the manager shows a folder panel (all / per-folder / uncategorized).

Assumptions recorded (minor points, open to revision):

- Folders are flat — no nesting.
- Deleting a folder never deletes its assets: its contents return to "uncategorized".
- Uploading from inside a folder places the new asset in that folder; the header page uploads go to "uncategorized" unless a folder is selected.
- Folder names are unique per instance (case-insensitive trim, like tags).

## Capabilities

### New Capabilities

- `asset-folders`: folder CRUD (create, rename, delete with keep-assets semantics), folder assignment of assets (move without touching the reference path), folder-aware listing and filtering, the standalone `/assets` manager page and its header entry.

### Modified Capabilities

- `assets`: the library listing carries each asset's folder and accepts a folder filter; upload accepts an optional destination folder. (This change stacks on the un-archived `assets` change — its capabilities are pending deltas; `assets` must be synced/archived before this change, and this change's deltas are written against those pending specs.)
- `record-asset-references`: the manager's upload no longer closes the manager nor auto-chooses; the dialog and the standalone page share the same manager surface (the page without a choosing action).

## Impact

- **Database**: one migration adding a `folders` table (id, name unique-ci, created_at) and an `asset_folder_id` column on `assets` (nullable, ON DELETE SET NULL).
- **Backend**: `assets` module gains folder CRUD endpoints (admin-free: every authenticated account manages folders, like assets) and a `folderId` on upload + listing/filter on `GET /api/assets`; new stable error codes (`folder_name_taken`, `folder_not_found`) translated fr/en.
- **Frontend**: the manager becomes a shared component with a folder panel; new `/assets` route registered in the shell header with an icon; upload flow stays open with the new asset visible; i18n fr/en for every new label.
- **References**: untouched — the reference form and tracking are path-based and remain byte-for-byte stable across moves (round-trip suite unaffected).
