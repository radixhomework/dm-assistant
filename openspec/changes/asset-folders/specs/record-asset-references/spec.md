## MODIFIED Requirements

### Requirement: Asset manager
The application SHALL offer one asset manager surface shared by the record form's asset fields, the editor's image action, and the standalone `/assets` page — a folder-panel library (all assets / per folder / uncategorized, newest first, scrollable by pages) with upload, per-asset delete with confirmation, and folder organization inside the dialog as well. Uploading SHALL show its progress and translated errors (too large, unsupported type), and a completed upload SHALL place the new asset at the top of the current view and keep the manager open — the DM chooses an asset by explicitly activating it, and choosing closes the manager. Uploading SHALL NOT alter the unsaved edits of the form or editor it was opened from. A deletion refused because records reference the asset SHALL display the in-use message with those records' titles.

#### Scenario: Reusing an uploaded image
- **WHEN** the DM uploads a PNG from the manager opened over the Illustration field
- **THEN** the manager stays open with the new asset at the top, and activating it chooses it and closes the manager

#### Scenario: Uploading a new image
- **WHEN** the DM uploads a PNG from the manager
- **THEN** the progress is displayed, then the new asset appears at the top of the current view and the manager stays open

#### Scenario: Upload without choosing
- **WHEN** the DM uploads an image and closes the manager without activating any asset
- **THEN** the field's value is unchanged and the upload itself is kept (the asset is in the library)

#### Scenario: Unsaved edits are preserved
- **WHEN** the DM uploads an image from the manager opened over an edit form with other fields modified
- **THEN** those modifications are still present after the upload

#### Scenario: Deleting an unused asset from the manager
- **WHEN** the DM activates delete on an asset no record references and confirms
- **THEN** the asset disappears from the library

#### Scenario: Deleting an asset in use from the manager
- **WHEN** the DM confirms the deletion of an asset referenced by the record "North Realm"
- **THEN** the deletion does not happen and the manager displays the in-use message naming "North Realm"

#### Scenario: Cancelled delete
- **WHEN** the DM activates delete on an asset and dismisses the confirmation
- **THEN** the asset is still listed

#### Scenario: Upload error is explained
- **WHEN** the DM tries to upload a file that is not a PNG, JPEG or WebP
- **THEN** the manager displays the unsupported-type message and the library is unchanged

### Requirement: Images in prose
The editor toolbar's image action SHALL open the asset manager instead of asking for a URL. Choosing an asset SHALL insert at the caret an image node whose destination is the asset's path and whose alternative text is the file name without its extension.

#### Scenario: Inserting an existing map into running notes
- **WHEN** the DM places the caret in the running notes, activates the image action and activates the asset `north-realm.png`
- **THEN** the editor shows the image at the caret and the saved markdown contains `![north-realm](/api/assets/<id>)`

#### Scenario: Uploading then inserting
- **WHEN** the DM activates the image action, uploads a new PNG from the manager and activates the new asset
- **THEN** the image is inserted at the caret and the manager closes

#### Scenario: Cancelled insertion
- **WHEN** the DM opens the manager from the image action and closes it without choosing
- **THEN** the document is unchanged
