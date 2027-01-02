## MODIFIED Requirements

### Requirement: Asset upload through the gateway
The application SHALL let every authenticated account upload an image by sending its bytes to the asset gateway under `/api/assets`, the identifier of the new asset being part of the request path and the upload replacing nothing. The bytes SHALL be forwarded to the storage without being held in memory as a whole. Uploads SHALL be limited to PNG, JPEG and WebP images: the type SHALL be decided from the bytes themselves, not from the declared content type. An upload exceeding the instance's maximum upload size, whose bytes are not a decodable image of an accepted type, or whose pixel count exceeds 100 megapixels SHALL be refused and leave nothing stored. An identifier SHALL belong to one asset, deleted or not: while backups are configured, an upload under an identifier whose objects the trash area or the asset mirror holds SHALL be refused with the taken-identifier error, and nothing stored SHALL be overwritten; a store that cannot answer the check SHALL refuse the upload as unavailable. Unauthenticated uploads SHALL be rejected.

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

#### Scenario: Same identifier as a deleted asset
- **WHEN** a DM uploads with the identifier of a deleted asset whose objects the trash area or the asset mirror holds
- **THEN** the upload is refused with the taken-identifier error, the stored copies are left as they were, and no object is written under the identifier

#### Scenario: Unauthenticated upload
- **WHEN** a request without a session uploads to the asset gateway
- **THEN** it is rejected and nothing is stored
