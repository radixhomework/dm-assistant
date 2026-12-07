## MODIFIED Requirements

### Requirement: Asset listing
`GET /api/assets` SHALL answer the paged library newest first with dimensions, reference counts and each asset's folder (id and name, null when uncategorized), and SHALL accept an optional folder filter (`?folder=<id>` for a folder, `?folder=none` for uncategorized). Every authenticated account keeps access.

#### Scenario: Listing carries folders
- **WHEN** asset A is in folder "Maps" and asset B is uncategorized
- **THEN** the listing shows A with `folder: { id, name: "Maps" }` and B with `folder: null`

#### Scenario: Folder filter
- **WHEN** the client requests `/api/assets?folder=<Maps id>`
- **THEN** only the assets of "Maps" are listed

## ADDED Requirements

### Requirement: Folder endpoints
The application SHALL expose folder management to every authenticated account: create (`POST /api/folders`), rename (`PATCH /api/folders/:id`), delete (`DELETE /api/folders/:id` — the assets return to uncategorized, never deleted) and list (`GET /api/folders`, with per-folder asset counts). A duplicate or empty trimmed name is refused (`folder_name_taken`, `folder_name_invalid`); an unknown id answers 404 (`folder_not_found`).

#### Scenario: Folder lifecycle through the API
- **WHEN** the client creates "Maps", renames it to "Maps dungeon", then deletes it
- **THEN** each step answers success, the asset counts move accordingly, and the assets survive the deletion

### Requirement: Upload destination folder
The upload endpoint SHALL accept an optional destination folder (a query or header parameter naming an existing folder); a valid folder places the new asset in it, an unknown folder id refuses the upload (`folder_not_found`) before any byte is stored, and no parameter leaves the asset uncategorized.

#### Scenario: Upload names an unknown folder
- **WHEN** the client uploads with a folder id that does not exist
- **THEN** the upload is refused before any transfer and no object is stored
