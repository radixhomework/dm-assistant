## MODIFIED Requirements

### Requirement: Asset library listing
The application SHALL provide an authenticated listing of the assets, newest first and in pages, each entry carrying the identifier, the stored file name, the display name (the file name without its extension), content type, size, pixel dimensions, upload date, the paths of the original and of the thumbnail, the number of records referencing it, and the asset's folder (identifier and name, `null` when uncategorized). The listing SHALL accept an optional folder filter: `?folder=<id>` for one folder, `?folder=none` for the uncategorized assets.

#### Scenario: Library feeds a picker
- **WHEN** an authenticated DM opens the asset picker
- **THEN** the most recently uploaded assets are listed first with their thumbnails

#### Scenario: Listing carries folders
- **WHEN** asset A is in folder "Maps" and asset B is uncategorized
- **THEN** the listing shows A with `folder: { id, name: "Maps" }` and B with `folder: null`

#### Scenario: Folder filter
- **WHEN** the client requests `/api/assets?folder=<Maps id>`
- **THEN** only the assets of "Maps" are listed

## ADDED Requirements

### Requirement: Folder endpoints
The application SHALL expose folder management to every authenticated account: create (`POST /api/folders`), rename (`PATCH /api/folders/:id`), delete (`DELETE /api/folders/:id` — the assets return to uncategorized, never deleted, and the answer counts the assets this deletion uncategorized) and list (`GET /api/folders`, with per-folder asset counts and the library's two aggregate counts — uncategorized and total). A duplicate name SHALL be refused (`folder_name_taken`), and so SHALL a name that is missing, blank or beyond 80 characters (`folder_name_invalid`); an unknown id, or one that is not a folder id, SHALL answer 404 (`folder_not_found`). None of these SHALL be a server error.

#### Scenario: Folder lifecycle through the API
- **WHEN** the client creates "Maps", renames it to "Maps dungeon", then deletes it
- **THEN** each step answers success, the asset counts move accordingly, and the assets survive the deletion

#### Scenario: A request the client got wrong
- **WHEN** the client creates a folder with a blank name, or renames or deletes a folder whose id is not a folder id
- **THEN** the answers are the stable client errors `folder_name_invalid` and `folder_not_found`, never a server error

#### Scenario: A move racing a folder deletion
- **WHEN** an asset is moved into a folder while that folder is being deleted
- **THEN** the move waits for the deletion, then fails with `folder_not_found`, and the deletion's answer counts only the assets it uncategorized

### Requirement: Upload destination folder
The upload endpoint SHALL accept an optional destination folder (a query parameter naming an existing folder); a valid folder places the new asset in it, an unknown folder id refuses the upload (`folder_not_found`) before any byte is stored, and no parameter leaves the asset uncategorized. A destination that disappears while the bytes are uploaded SHALL refuse the upload with the same code and leave neither an asset nor an object.

#### Scenario: Upload names an unknown folder
- **WHEN** the client uploads with a folder id that does not exist
- **THEN** the upload is refused before any transfer and no object is stored

#### Scenario: Upload destination vanishes during the transfer
- **WHEN** the client uploads with a folder id that is deleted after the pre-transfer check and before the asset is recorded
- **THEN** the upload is refused with `folder_not_found`, and neither an asset nor an object remains
