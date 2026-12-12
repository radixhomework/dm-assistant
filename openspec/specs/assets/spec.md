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
The application SHALL provide an authenticated listing of the assets, newest first and in pages, each entry carrying the identifier, file name, content type, size, pixel dimensions, upload date, the paths of the original and of the thumbnail, and the number of records referencing it.

#### Scenario: Library feeds a picker
- **WHEN** an authenticated DM opens the asset picker
- **THEN** the most recently uploaded assets are listed first with their thumbnails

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
