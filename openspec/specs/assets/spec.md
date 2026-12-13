# assets Specification

## Purpose

Stores the DM's images (maps, illustrations) in an internal S3-compatible store and serves them through the application's single door: upload, download, thumbnails and deletion never expose the storage itself.

## Requirements

### Requirement: Asset upload through the gateway
The application SHALL let every authenticated account upload an image by sending its bytes to the asset gateway under `/api/assets`, the identifier of the new asset being part of the request path and the upload replacing nothing. The bytes SHALL be forwarded to the storage without being held in memory as a whole. Uploads SHALL be limited to PNG, JPEG and WebP images: the type SHALL be decided from the bytes themselves, not from the declared content type. An upload exceeding the instance's maximum upload size, whose bytes are not a decodable image of an accepted type, or whose pixel count exceeds 100 megapixels SHALL be refused and leave nothing stored. Unauthenticated uploads SHALL be rejected.

#### Scenario: A map is uploaded
- **WHEN** an authenticated DM uploads the bytes of a 12 MB PNG named `north-realm.png`
- **THEN** an asset is created with that file name, type `image/png`, its size and pixel dimensions, and the original bytes are stored unchanged

#### Scenario: Type is read from the bytes
- **WHEN** a DM sends a JPEG while declaring `Content-Type: image/png`
- **THEN** the asset is stored and later served with the content type `image/jpeg`

#### Scenario: Disguised file is refused
- **WHEN** a DM uploads a file whose bytes are an SVG or an executable although its name ends in `.png`
- **THEN** the upload is refused with the unsupported-type error and no object remains in the storage

#### Scenario: Oversized upload is cut short
- **WHEN** an upload exceeds the instance's maximum upload size
- **THEN** the transfer is aborted as soon as the limit is crossed, the upload is refused with the too-large error and no object remains in the storage

#### Scenario: Same identifier twice
- **WHEN** a DM uploads with an identifier already used by an asset
- **THEN** the upload is refused and the existing asset is left untouched

#### Scenario: Unauthenticated upload
- **WHEN** a request without a session uploads to the asset gateway
- **THEN** it is rejected and nothing is stored

### Requirement: Asset download through the gateway
The application SHALL serve an asset's original bytes and its thumbnail to authenticated accounts from the same origin as the application, under `/api/assets`. The response SHALL carry the asset's exact content type, `X-Content-Type-Options: nosniff`, an entity tag and a cache policy allowing the browser to keep the resource without revalidation for one year — assets are never rewritten. A conditional request matching the entity tag SHALL be answered with `Not Modified`. No URL produced by the application SHALL contain the storage's address.

#### Scenario: A record sheet displays its illustration
- **WHEN** an authenticated DM opens a record whose illustration references an asset
- **THEN** the browser fetches the image from the application's own origin with the session cookie, and the storage endpoint appears nowhere in the page

#### Scenario: Revalidation is free
- **WHEN** the browser re-requests an asset presenting the entity tag it received
- **THEN** the application answers `304 Not Modified` without transferring the bytes

#### Scenario: Unknown asset
- **WHEN** an asset identifier that matches no asset is requested
- **THEN** the gateway answers `404`

#### Scenario: Unauthenticated download
- **WHEN** a request without a session asks for an asset
- **THEN** it is rejected

### Requirement: Thumbnails
The application SHALL produce a WebP thumbnail for every uploaded image at upload time, with its longest edge at most 1024 pixels and never larger than the original, stored next to the original and served through the gateway under the asset's path. An animated image SHALL produce a still thumbnail of its first frame. An upload whose thumbnail cannot be produced SHALL fail as a whole, leaving no asset and no object.

#### Scenario: Thumbnail dimensions
- **WHEN** a 4000 × 2000 image is uploaded
- **THEN** its thumbnail measures 1024 × 512 and is served as `image/webp`

#### Scenario: Small image is not upscaled
- **WHEN** a 300 × 300 image is uploaded
- **THEN** its thumbnail measures 300 × 300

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
### Requirement: Asset deletion
The application SHALL let every authenticated account delete an asset. Deleting an asset referenced by at least one record SHALL be refused with the list of the referencing records (slug and title); an unreferenced asset SHALL be removed together with its original, its thumbnail and its metadata.

#### Scenario: Referenced asset is protected
- **WHEN** a DM deletes the asset used as the illustration of the record "North Realm"
- **THEN** the deletion is refused with the in-use error and the answer names "North Realm"

#### Scenario: Unreferenced asset is removed
- **WHEN** a DM deletes an asset no record references
- **THEN** the asset, its original and its thumbnail are gone, and a later request for it answers `404`

#### Scenario: Record deletion releases the asset
- **WHEN** the only record referencing an asset is deleted
- **THEN** the asset becomes deletable

### Requirement: Maximum upload size
The maximum upload size SHALL be an instance setting, defaulting to 50 MB when no value is stored, read on every upload. A stored value that is not a positive number of bytes SHALL fall back to the default instead of failing.

#### Scenario: Lowered limit applies at once
- **WHEN** an administrator lowers the maximum upload size and a DM then uploads an image above the new limit
- **THEN** the upload is refused with the too-large error and nothing is stored

#### Scenario: No value stored
- **WHEN** an image of 12 MB is uploaded on an instance whose setting was never edited
- **THEN** the upload is accepted

### Requirement: Storage configuration
The application SHALL address its storage through the instance configuration: endpoint, region, bucket and credentials. Configuration values that are syntactically invalid SHALL prevent startup with an error naming the offending variable. The bucket SHALL be created on first use when the storage does not hold it yet.

#### Scenario: Development stack works out of the box
- **WHEN** the application starts with the documented default storage variables against the development stack
- **THEN** the first upload succeeds, the bucket having been created if needed

#### Scenario: Invalid bucket rejected
- **WHEN** the application starts with an empty `S3_BUCKET`
- **THEN** startup fails with an error naming `S3_BUCKET`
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
