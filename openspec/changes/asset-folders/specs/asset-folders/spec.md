## Purpose

Lets the DM organize uploaded images into flat folders, from a standalone asset manager page reachable from the header, without ever breaking the references records hold — a reference is the asset's gateway path, and moving never changes it.

## ADDED Requirements

### Requirement: Folder management
The application SHALL let every authenticated account create, rename and delete folders from the asset manager (dialog and standalone page alike). Folder names SHALL be trimmed and unique per instance, case-insensitively; a duplicate or empty name SHALL be refused with a stable error code. Deleting a folder SHALL NOT delete its assets — its contents become uncategorized.

#### Scenario: Creating a folder
- **WHEN** the DM creates a folder named "Maps"
- **THEN** the folder appears in the manager's folder panel and accepts assets

#### Scenario: Duplicate name refused
- **WHEN** the DM creates a folder named "maps" while "Maps" exists
- **THEN** the creation is refused with a stable error code and no folder is created

#### Scenario: Deleting a folder keeps its assets
- **WHEN** the DM deletes the folder "Maps" holding three assets
- **THEN** the folder disappears and the three assets are listed as uncategorized, still referenced by any record that references them

### Requirement: Moving assets between folders
The application SHALL let the DM move an asset into a folder, into the uncategorized area, or from one folder to another. A move SHALL only change the asset's folder metadata: the asset's gateway path is unchanged, so every record reference continues to resolve, and the record sheets keep displaying the same image without any edit.

#### Scenario: Moving an asset keeps record references
- **WHEN** a record references asset A and the DM moves asset A from "Uncategorized" to "Maps"
- **THEN** the record sheet still displays asset A's thumbnail and the reference count is unchanged

#### Scenario: Moving to uncategorized
- **WHEN** the DM removes asset A from folder "Maps"
- **THEN** asset A is listed under uncategorized and still resolves at its gateway path

### Requirement: Folder-aware library
The manager (dialog and standalone page) SHALL show a folder panel with every folder, an "all assets" view and an uncategorized view, each with the asset count. Selecting a folder SHALL list only its assets, newest first. Uploading while a folder is selected SHALL place the new asset in that folder; uploading from the uncategorized or all-assets view SHALL leave it uncategorized. The listing of each asset carries its folder so the standalone page can show and change it.

#### Scenario: Filtering by folder
- **WHEN** the DM selects the folder "Maps" in the manager
- **THEN** only the assets of "Maps" are listed

#### Scenario: Upload inside a folder
- **WHEN** the DM uploads an image while the folder "Maps" is selected
- **THEN** the new asset appears in the current view and belongs to "Maps"

### Requirement: Standalone asset manager page
The application SHALL offer a dedicated asset manager page at `/assets`, opened from a header icon like the other header quick links. The page SHALL offer the library (paged, newest first), upload with progress and translated errors, folder organization (create, rename, delete, move) and per-asset delete with confirmation — without any choosing action, as the page organizes rather than picks. Every authenticated account SHALL reach it; records' edit flows keep using the dialog.

#### Scenario: Opening the manager from the header
- **WHEN** the DM activates the header's assets icon
- **THEN** the `/assets` page opens on the library without leaving any unsaved record edit in a broken state (navigation follows the usual in-app rules)

#### Scenario: Organizing without editing a record
- **WHEN** the DM moves an asset to a folder from the `/assets` page
- **THEN** the move is saved immediately and no record edit form was involved
