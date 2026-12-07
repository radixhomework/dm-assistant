## MODIFIED Requirements

### Requirement: Asset manager
The application SHALL offer one asset manager surface shared by the record form's asset fields, the editor's image action, and the standalone `/assets` page — a folder-panel library (all assets / per folder / uncategorized, newest first, scrollable by pages) with upload, per-asset delete with confirmation, and folder organization inside the dialog as well. Uploading SHALL show its progress and translated errors (too large, unsupported type), and a completed upload SHALL place the new asset at the top of the current view and keep the manager open — the DM chooses an asset by explicitly activating it, and choosing closes the manager. Uploading SHALL NOT alter the unsaved edits of the form or editor it was opened from. A deletion refused because records reference the asset SHALL display the in-use message with those records' titles.

#### Scenario: Reusing an uploaded image
- **WHEN** the DM uploads a PNG from the manager opened over the Illustration field
- **THEN** the manager stays open with the new asset at the top, and activating it chooses it and closes the manager

#### Scenario: Upload without choosing
- **WHEN** the DM uploads an image and closes the manager without activating any asset
- **THEN** the field's value is unchanged and the upload itself is kept (the asset is in the library)

#### Scenario: Unsaved edits are preserved
- **WHEN** the DM uploads an image from the manager opened over an edit form with other fields modified
- **THEN** those modifications are still present after the upload
