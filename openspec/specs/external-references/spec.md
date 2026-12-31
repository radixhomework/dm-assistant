# external-references Specification

## Purpose

Gives the DM a local catalogue of deep links to external reference sites (aidedd.org, 5e.tools, …) grouped by source and type, surfaced as badges at render time and reachable through a distinct Reference channel — the application links, it never copies external content (GOVERNANCE §4).

## Requirements

### Requirement: External source registry
The application SHALL maintain a registry of external reference sources, managed by an administrator: each source carries a name, an optional URL template (with a `{name}` placeholder used to prefill manual additions) and an enabled flag. Disabling a source SHALL remove its entries from the catalogue, the Reference channel and the render-time badges, without deleting them; re-enabling restores them. The registry SHALL be independent of the catalog-import sources — a deep-link site is not an import provenance.

#### Scenario: Sources managed in the admin panel
- **WHEN** an administrator creates the sources "aidedd.org" and "5e.tools" with their URL templates
- **THEN** both are available for reference entries and displayable as badge labels

#### Scenario: Disabled source hides its entries
- **WHEN** a source is disabled after entries were created under it
- **THEN** its entries disappear from the catalogue, the Reference channel and the badges, and reappear when the source is re-enabled

### Requirement: External references catalogue
The application SHALL maintain a catalogue of external reference entries, each carrying a source, a kind (free value normalized like tags — monster, spell, item, …), a name and the deep-link URL; entries SHALL be grouped by source and kind in every listing. Administrators SHALL manage entries from the admin panel (create with URL-template prefill, edit, delete) and SHALL import entries in bulk from a JSON file (documented format, targeted at one chosen source; existing same-kind same-name entries are updated, others created, nothing deleted — the run reports what it did). Administrators SHALL also remove entries in bulk through a purge flow per source, mirroring the imported-catalog purge: a preview listing the entries the chosen source carries, per-entry checkboxes with a select-all control, and a confirmed one-transaction deletion reporting the removed entries. Sources themselves stay non-deletable, like the catalog provenance registry — disabling remains the way to retire a source. The import is a human action launched from the admin panel, never triggered by the AI, never scheduled. The catalogue SHALL store links only — no content is copied from external sites.

#### Scenario: Manual entry with template prefill
- **WHEN** an administrator adds an entry named "Goblin" under a source whose URL template is `https://aidedd.org/dnd/monstres.php?cle={name}`
- **THEN** the URL field prefills from the template and the entry is stored with its resolved URL and chosen kind

#### Scenario: Bulk import reports its effect
- **WHEN** an administrator imports a JSON file of entries for the source "5e.tools"
- **THEN** same-kind same-name entries are updated, new entries are created, nothing is deleted, and the report states each update and creation

#### Scenario: Catalogue grouped by source and kind
- **WHEN** the catalogue is listed (admin view or Reference channel)
- **THEN** entries are grouped by source, then by kind, alphabetically

#### Scenario: Import into a disabled source says where the entries went
- **WHEN** an administrator imports entries into a disabled source
- **THEN** the entries are stored, the import report states that they stay hidden from every list until the source is enabled, the picker names the source as disabled, and the entries list says it leaves out such sources

#### Scenario: Purge removes a source's entries after confirmation
- **WHEN** an administrator opens the purge for the source "AideDD Sorts", previews its entries, selects all and confirms
- **THEN** every selected entry is deleted in one transaction and the report states the removed entries

### Requirement: Render-time reference badges
A record's reading view SHALL display the external reference entries whose name matches the record's title (case-insensitive, accent-insensitive exact match) as badges labeled by source, each opening the deep link in a new tab (noopener). Entries of disabled sources SHALL NOT produce badges; records without matching entries SHALL display no badge section.

#### Scenario: Matching title produces badges
- **WHEN** a record titled "Goblin" exists and the catalogue holds entries named "Goblin" under two sources
- **THEN** the record's sheet displays two source-labeled badges, each linking to the corresponding deep URL

#### Scenario: Accent-insensitive match
- **WHEN** a record is titled "Épée courte" and the catalogue holds an entry named "Epee courte" of the same normalized form
- **THEN** the badge is displayed

#### Scenario: No match, no badges
- **WHEN** a record's title matches no catalogue entry
- **THEN** no badge section appears on the sheet

### Requirement: Reference channel
The editor SHALL offer a distinct Reference channel — a button in the editor toolbar — opening a searchable view of the catalogue with source, kind and name filters, each entry opening its deep link in a new tab (noopener). The channel SHALL also insert: activating an entry SHALL offer inserting a reference token at the caret (Inserted reference tokens), and prose fields SHALL autocomplete the catalogue on the `$` trigger — accent-insensitive name fragments, mirroring the `@` trigger for record links. The channel remains a links-only surface: no external content is ever copied into the record (GOVERNANCE §4). The channel is available to every authenticated DM account (it is a writing aid, not an administration surface).

#### Scenario: Lookup from the editor
- **WHEN** the DM activates the Reference button while editing a record
- **THEN** a panel opens listing the catalogue with its filters, and each entry offers opening the deep link and inserting its token into the prose

#### Scenario: Filtered lookup
- **WHEN** the DM filters the panel by kind `monster` and a name fragment
- **THEN** only matching entries of that kind are listed

#### Scenario: Dollar-trigger autocomplete in prose
- **WHEN** the DM types `$gob` in a prose field and the catalogue holds the entry "Goblin"
- **THEN** the autocompletion suggests it (accent-insensitive on the name fragment) and selecting it inserts the reference token at the caret

### Requirement: Inserted reference tokens
A prose field SHALL accept reference tokens written `$name`, each carrying the entry's name. The token SHALL resolve its deep-link URL at render time from the catalogue — accent/case-insensitive exact match on the name, entries of disabled sources excluded — and render every matching enabled entry as an inline link labeled by the entry name: a single match reads as the bare name, several matches each carry their source label and are separated (mirroring the badges' ambiguity-visible trade-off). The dead mark SHALL appear only once the catalogue has answered without a match — while it loads or if it fails, the token reads as its bare name. Reference surfaces SHALL carry no hover behavior: no tooltip, no preview. A token whose name matches no enabled entry (deleted, renamed, or only under disabled sources) SHALL render as plain marked text — never invented content, never a dead URL. In the editing view — the editable editor and the autocompletion list — a token SHALL display its name alone, without the `$` trigger, its style telling it apart from the prose. Tokens SHALL serialize bare (`$name`) only when the name is a letter followed by letters, digits and dashes, and in the quoted form (`$"name"`, backslash escaping the next character) otherwise, so that sentence punctuation stays outside the token and every catalogue name reads back unchanged. Tokens SHALL survive the markdown round-trip unchanged. Pressing Backspace on a token SHALL turn it back into its `$` trigger, never into the record-mention `@`. The editor SHALL keep every token separated by a space from adjacent text that the plain form would absorb or that would swallow its trigger, so a token never changes name — nor disappears into plain text — across a save and a reload. Text that merely looks like a trigger SHALL stay literal across a save and a reload: the serializer escapes a `$` that would otherwise be read back as a token, while tokens keep their bare form.

#### Scenario: Inserted token renders as a link
- **WHEN** a record's prose carries a token for the entry "Goblin" under "aidedd.org" and the catalogue holds it as the only match
- **THEN** the reading view renders an inline link to the deep URL, reading as the bare entry name

#### Scenario: Several sources match a token
- **WHEN** the catalogue holds "Goblin" under two enabled sources
- **THEN** the reading view renders two separated links, each followed by its source label

#### Scenario: Nothing happens on hover
- **WHEN** the DM hovers a reference link or a reference badge
- **THEN** nothing is displayed beyond the element itself — no tooltip, no preview

#### Scenario: Unavailable entry renders marked, not dead
- **WHEN** the entries behind a token no longer match its name — deleted or renamed — or belong to disabled sources only, leaving no enabled match
- **THEN** the token renders as plain marked text, not as a link to a removed entry

#### Scenario: Sentence punctuation stays outside the token
- **WHEN** a prose field carries `$Goblin.`
- **THEN** the token's name is `Goblin`, the period stays prose, and the saved markdown reopens identically

#### Scenario: Deleting a token reopens its own trigger
- **WHEN** the DM presses Backspace on a reference token
- **THEN** the token becomes a `$` trigger reopening the reference autocompletion, never the record-mention popup

#### Scenario: A token never merges with the text beside it
- **WHEN** a token ends up directly preceded by bare text ending with a letter or digit, or directly followed by bare text starting with a letter, digit or dash while its name is in the bare form — by typing beside it, deleting the space or apostrophe between them, or inserting from the panel
- **THEN** the editor keeps a space between them, and the saved markdown reopens with the token's name unchanged

#### Scenario: A literal trigger stays literal
- **WHEN** a prose field carries plain text such as `Costs $Goblin today` (typed with the autocompletion declined) or a backslash-escaped `\$Goblin`
- **THEN** saving keeps it as text and reopening shows the same text — never a reference — while a token beside it keeps its bare form

#### Scenario: An already separated neighbour stays as written
- **WHEN** the text beside a token carries a mark (`**abc**$Goblin`), or the text after it follows a quoted name (`$"Magic Missile"-based`)
- **THEN** the editor adds nothing: the delimiter already separates, and the markdown round-trips byte for byte

#### Scenario: No trigger on a token while editing
- **WHEN** the editable editor shows a prose field carrying `$Goblin`
- **THEN** the token reads `Goblin`, and the autocompletion list shows its entries by name alone

#### Scenario: Round-trip stability
- **WHEN** a record whose prose carries a reference token is saved and reloaded
- **THEN** the markdown diff on a real template is empty

