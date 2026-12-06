## MODIFIED Requirements

### Requirement: Prose editor with toolbar
Prose fields declared by the record's template SHALL be edited through a TipTap rich-text editor offering: bold, italic, strikethrough, headings, inline code, fenced code, hard breaks, ordered/unordered/nested lists, blockquotes, GFM tables, links, images, and horizontal rules. The editor SHALL load the stored markdown and serialize back on save through the same parse → serialize contract the round-trip suite gates; every construct the toolbar offers SHALL be covered by the corpus. The record form SHALL NOT offer a generic body field — the templates define every field of a record, and none declares a body. A mounted editor SHALL also follow externally supplied markdown changes (a record refetch while it stays mounted): the displayed document updates to the new content unless the DM is actively typing in that field — in-progress input is never clobbered. The toolbar's image action SHALL open the asset manager, never a URL typed in a prompt; images are always stored assets (the `record-asset-references` capability owns the manager and the reference form).

#### Scenario: Prose round-trips through the editor
- **WHEN** a prose field is loaded into the editor and saved without edits
- **THEN** the stored markdown is unchanged apart from the canonical form (byte-for-byte)

#### Scenario: No generic body field
- **WHEN** any record edit form or reading view is rendered
- **THEN** no body field or body editor appears — only template-declared fields

#### Scenario: Mounted editor follows a refetch
- **WHEN** a record refetch changes a prose field while its editor stays mounted
- **THEN** the editor displays the new content; while the DM is typing in that field the draft is left untouched

#### Scenario: Mention navigation resolves the target's domain URL
- **WHEN** the DM activates a mention in a reading view
- **THEN** the application resolves the target by its slug and navigates to its domain URL — /lore/<uuid> for world records, the campaign hierarchy URL for campaign records

#### Scenario: Toolbar constructs stay covered
- **WHEN** a new construct is added to the toolbar or as a custom node
- **THEN** the round-trip corpus gains a fixture for it before the editor ships it

#### Scenario: Image action opens the library
- **WHEN** the DM activates the toolbar's image action
- **THEN** the asset manager opens and no URL prompt is shown
