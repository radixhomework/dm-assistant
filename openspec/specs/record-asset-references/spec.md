# record-asset-references Specification

## Purpose

Links the DM's uploaded images to records: the Illustration field and images in prose reference stored assets, the application keeps track of every reference, and images are consulted in a scaled viewer.

## Requirements

### Requirement: Asset reference form
An asset reference SHALL be the application's own path for one asset (`/api/assets/<id>`), stored as this plain string in the record's fields: the value of an asset-typed field such as `illustration`, or the image destination of a `![alt](path)` image inside a prose field — so the markdown round-trip stays byte-for-byte. This SHALL be the only accepted form for an image: an asset-typed field holding any other value SHALL be rejected as an invalid field by the template validation, and saving a prose field containing an image whose destination is not an asset path SHALL be refused. An external image is referenced by a link, never embedded.

#### Scenario: Reference round-trips
- **WHEN** a prose field contains `![North Realm](/api/assets/<id>)` and is loaded into the editor then saved without edits
- **THEN** the stored markdown is unchanged

#### Scenario: Illustration must be an asset
- **WHEN** a record is saved with `https://example.com/map.png` as its illustration
- **THEN** the save is refused as an invalid field

#### Scenario: External image in prose is refused
- **WHEN** a record is saved with a prose field containing `![Tower](https://example.com/tower.png)`
- **THEN** the save is refused and the stored record is unchanged

#### Scenario: External link in prose is fine
- **WHEN** a record is saved with a prose field containing `[The tower](https://example.com/tower)`
- **THEN** the save is accepted

### Requirement: Reference tracking
On every record save the application SHALL recompute the set of assets referenced by the record's fields — asset-typed field values and image destinations in prose — so that set is exactly what the stored fields reference. Saving a record whose fields reference an asset that does not exist SHALL be refused. Deleting a record SHALL remove its references.

#### Scenario: Illustration and prose image are both tracked
- **WHEN** a record is saved with asset A as its illustration and an image pointing at asset B in its running notes
- **THEN** the record references exactly A and B

#### Scenario: Same asset twice
- **WHEN** a record is saved with the same asset as its illustration and inside an image of its prose
- **THEN** the record references that asset once

#### Scenario: Removing the illustration releases the asset
- **WHEN** the DM removes the illustration of a record and saves
- **THEN** the record no longer references that asset

#### Scenario: Unknown asset refused
- **WHEN** a record is saved with an illustration path naming no existing asset
- **THEN** the save is refused and the stored record is unchanged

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
### Requirement: Asset manager for the Illustration field
The edit form SHALL edit an asset-typed field through the asset manager instead of a free-text input: the field previews the current asset's thumbnail, lets the DM remove it, and opens the manager to reuse an existing asset or upload a new one. Choosing an asset SHALL replace the field's current value with the chosen asset's path; the record stores it on save.

#### Scenario: Choosing an illustration
- **WHEN** the DM opens the manager for the Illustration field and activates an asset of the library
- **THEN** the form previews that asset's thumbnail and saving the record stores its path

#### Scenario: Replacing an illustration
- **WHEN** the Illustration field already holds asset A and the DM chooses asset B
- **THEN** the form previews B and saving the record leaves the record referencing B only

#### Scenario: Removing the illustration
- **WHEN** the DM activates the remove action of the Illustration field and saves
- **THEN** the record has no illustration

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
### Requirement: Scaled viewer
In reading views, an image whose asset is referenced (record illustration, image in prose) SHALL display the asset's thumbnail; activating it SHALL open a viewer showing the original scaled to fit the viewport, with a way to see it at natural size and a close action. An image whose asset cannot be loaded SHALL display its alternative text only and SHALL NOT open the viewer.

#### Scenario: Consulting a map
- **WHEN** the DM activates the illustration on a record sheet
- **THEN** the viewer opens with the original scaled to fit the viewport

#### Scenario: Consulting an image inside prose
- **WHEN** the DM activates an image inside a record's running notes
- **THEN** the viewer opens with that image's original

#### Scenario: Closing the viewer
- **WHEN** the DM activates the close action or presses Escape
- **THEN** the viewer closes and the sheet is shown again
