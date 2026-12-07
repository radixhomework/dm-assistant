## Context

See `proposal.md` — Why. What shapes the approach:

- **The asset gateway is R2-fresh.** `assets` (id, s3_key, thumbnail_key, file_name, content_type, size, width, height, uploaded_by, uploaded_at) and `asset_references` exist; the reference form is the exact path `/api/assets/<uuid>` tracked on every save. The manager dialog (`assets-manager.tsx`) owns listing, upload (XHR progress), delete with the in-use refusal, and is opened by the record form's asset fields, the editor's `onPickImage`, and nowhere else — there is no standalone page.
- **The R2 spec pins the current upload behaviour** ("a completed upload places the new asset at the top of the library already chosen" and the manager closes). The DM's request of 2026-12-07 reverses the auto-close/auto-select: the delta in this change modifies the pending `record-asset-references` requirement.
- **The header quick links** (gaps, search, account) are rendered by the shell banner; the `/assets` page joins them. The list pages live under `app-web/src/pages/` with colocated `.test.tsx` files and the impeccable skills govern UI work.
- **Constraints.** ARCHITECTURE §6: assets are immutable objects keyed by client UUID; the reference form is path-based (decision D1 of the assets change) — this is exactly what makes folder moves harmless. Charter rule 3 (fluid prose) does not apply here; this is Operate-mode UI.

## Goals / Non-Goals

**Goals:**

- Organize a growing library: flat folders, moves, and a full-screen manager reachable without editing a record.
- Zero reference breakage by construction — a move never touches the object keys or the reference paths.
- One manager surface for the dialog and the page: same grid, same upload, same delete; the page differs only by having no choosing action.

**Non-Goals:**

- Nested folders, per-folder permissions, folder-scoped MCP access — parking lot.
- Re-parenting assets in bulk (multi-select) — one move at a time for now.
- Renaming/re-titling assets (parked since the assets change proposal).

## Decisions

### D1 — Folders are metadata on the asset row, never part of the path

A `folders` table (id, name, created_at) and `assets.folder_id` (nullable, ON DELETE SET NULL). The gateway path, the object keys and `asset_references` are untouched by a move: the reference form stays `/api/assets/<uuid>`, the round-trip suite is unaffected, and the R2 tracking requires nothing new.

- *Alternative: path-prefixed folders (`/api/assets/folders/maps/<uuid>`).* Breaks the D2 immutability story (references would dangle on a move), costs a migration of every stored reference, and buys nothing — the DM sees folders only in the manager.

### D2 — Flat folders, unique case-insensitive trimmed names

One level, name unique per instance (trim + case-fold compare, mirroring the tags normalization). Deleting a folder sets its assets' `folder_id` to null (database-enforced by ON DELETE SET NULL; the service answers with the moved count). The DM confirmed the flat model implicitly by asking to "range" images, not to build a tree; nesting is parked.

### D3 — One manager component, two hosts

`AssetManager` keeps its dialog role and gains a `variant: "dialog" | "page"`: the page host (`/assets` route) renders the same component without the choosing action. The folder panel (all / folders / uncategorized, with counts) is part of the shared component, so both hosts filter identically. Upload passes the selected folder; the header page starts on "all assets".

- The dialog keeps the record-editor contract: choosing (an explicit activation) closes it and resolves the pick; uploading does neither. The R2 auto-close behaviour is removed by this change's spec delta.

### D4 — Upload carries the folder as a query parameter

`PUT /api/assets/:id/:fileName?folder=<id>` — validated against the folders table **before** the transfer starts (unknown id → 404 `folder_not_found`, no bytes stored), matching the upload path's refuse-early rule (Content-Length above the cap). The listing gains `folder: { id, name } | null` and `?folder=<id>` / `?folder=none` filters.

- *Alternative: multipart or JSON envelope.* Breaks the raw-body streaming contract (ARCHITECTURE §6).

### D5 — Move endpoints are asset-level and folder-level

- `PATCH /api/assets/:id` accepting `{ folderId: string | null }` — the only mutable field of an asset (immutability otherwise intact, so the immutable cache policy still holds).
- Folder CRUD at `/api/folders` (`POST`, `PATCH`, `DELETE`, `GET` with asset counts). Delete answers with the count of assets returned to uncategorized. New error codes: `folder_name_taken`, `folder_name_invalid`, `folder_not_found`.
- Every authenticated account manages folders, like assets — the P1 access rule; no new admin surface.

### D6 — Header entry and page behaviour

The shell banner gains an images icon next to the existing quick links, navigating to `/assets`. The page is a standard list page (same router pattern, colocated tests); it does not intercept unsaved-edit guards because it writes nothing of the record forms — its actions (move, delete, upload, folder CRUD) save immediately.

### D7 — Change stacking on the un-archived `assets` change

The `assets` and `record-asset-references` capabilities exist only as deltas of the still-active `assets` change, so this change's MODIFIED deltas have no main-spec target yet (the validator notes it). **Archive order is part of the plan: `assets` first, then `asset-folders`** — or a `openspec-sync-specs` of the assets change immediately before archiving this one. The deltas here are written against the assets change's pending spec texts.

## Risks / Trade-offs

- [The R2 manager tests pin the auto-close-on-upload behaviour] → This change rewrites those component tests (upload keeps the manager open, choosing still closes). The record-form flows keep their contract (choosing writes the draft value).
- [Two upload entry points could drift on the folder parameter] → One client function (`uploadAsset`) gains the optional folder; both hosts pass it or omit it.
- [Folder rename/move races with concurrent uploads] → Moves and uploads are single-row writes; an upload into a folder deleted mid-transfer fails the pre-transfer folder check or the FK — both refuse, nothing dangles.
- [Header crowding] → One icon, consistent with the existing quick links; the sidebar stays untouched.

## Migration Plan

Additive: one migration (new table + nullable column). Deploy as usual (image rebuilt on the instance) — the same instance that needed the manual `migrate` on the R2 deploy; P6's migrate-on-startup ticket covers the general case. Rollback: deploy the previous image; the table and column stay unused.

## Open Questions

None that change the specs, the approach or the tasks.
