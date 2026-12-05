## Purpose

Makes the charter's gap markers accountable: every pending `[TO BE SPECIFIED: …]` marker written by the DM is detected and listed in a queryable inventory — a report the DM resolves by editing records; the application never fills or auto-resolves a gap (charter rule 2).

## ADDED Requirements

### Requirement: Gap marker detection
The application SHALL detect pending gap markers in record text field values (prose and short-text field types), matching the literal structured marker `[TO BE SPECIFIED]` and its annotated form `[TO BE SPECIFIED: <note>]` — the uppercase literal, not a case-insensitive approximation; bracketed text that does not start the marker (a mention list, an editorial note) SHALL NOT match. Detection runs against the stored records whenever the inventory is queried, so the inventory reflects the records as saved. The uppercase words are matched as they stand: formatting inside them (`[TO BE **SPECIFIED**: note]`) leaves the stored text without the literal, and such text SHALL NOT be inventoried; formatting inside the note leaves the marker, and the inventory lists the note as stored. The scanned text is the registry's prose and short-text keys plus the `era` of a calendar date (the free short text of the date vocabulary); the free numeric strings (population, member counts, weight, level) and the Statistics block are not scanned — a number left to fill is an empty field, not a marker.

#### Scenario: Marker detected with its note
- **WHEN** a record's prose field contains `[TO BE SPECIFIED: founding date]`
- **THEN** the inventory lists this record, this field and the note `founding date`

#### Scenario: Bare marker detected
- **WHEN** a record's short-text field contains `[TO BE SPECIFIED]`
- **THEN** the inventory lists this record and field with no note

#### Scenario: Marker in a calendar date's era
- **WHEN** an event's start date carries `[TO BE SPECIFIED: the era's name]` in its `era`
- **THEN** the inventory lists this event, this date field and the note `the era's name`

#### Scenario: Marker in a numeric string is not inventoried
- **WHEN** a record's population field contains `[TO BE SPECIFIED]`
- **THEN** it is not inventoried

#### Scenario: Formatting inside the marker's words
- **WHEN** a record's prose field contains `[TO BE **SPECIFIED**: the date]`
- **THEN** it is not inventoried

#### Scenario: Marker-like text is not a marker
- **WHEN** a field contains bracketed text that is not the marker (e.g. `[TO BE SPECIFIEDX]` or `[see SPECIFIED rules]`)
- **THEN** it is not inventoried

#### Scenario: Inventory reflects saves
- **WHEN** the DM removes a marker from a record and saves
- **THEN** the inventory no longer lists that marker

### Requirement: Markers stand out in the reading view
In the reading view of a record's prose, the application SHALL render a pending gap marker as a distinct badge — an icon followed by the marker's note, the icon alone for a bare marker. The rendering SHALL be presentational only: the stored markdown, the text copied from the page and the editing view keep the literal marker. The reading view and the inventory SHALL agree on what a marker is: text the inventory does not list gets no badge.

#### Scenario: Annotated marker in the reading view
- **WHEN** a record's prose field contains `[TO BE SPECIFIED: founding date]` and the DM opens its reading view
- **THEN** the marker shows as the badge icon followed by `founding date`, and the stored text still reads `[TO BE SPECIFIED: founding date]`

#### Scenario: Marker spanning a formatting change
- **WHEN** a marker's note is partly in bold and the DM opens the reading view
- **THEN** the marker shows as one badge followed by the whole note

#### Scenario: Formatting inside the marker's words in the reading view
- **WHEN** a record's prose field contains `[TO BE **SPECIFIED**: the date]` and the DM opens its reading view
- **THEN** the text is shown as written, without a badge, as the inventory does not list it

#### Scenario: Bare marker in the reading view
- **WHEN** a record's prose field contains `[TO BE SPECIFIED]` and the DM opens its reading view
- **THEN** the marker shows as the badge icon alone

#### Scenario: The editing view keeps the literal marker
- **WHEN** the DM opens the record for editing
- **THEN** the field shows the literal `[TO BE SPECIFIED: founding date]`

### Requirement: Gap inventory API
The application SHALL expose an authenticated inventory endpoint returning the pending markers grouped by record — record slug, title, type, field label and note — with the affected-record count and total marker count, filterable by template type and ordered by record title.

#### Scenario: Grouped and filterable listing
- **WHEN** the endpoint is called with a type filter
- **THEN** only markers of records of that type are returned, grouped by record, with accurate counts for the filtered scope

#### Scenario: No pending markers
- **WHEN** the endpoint is called and no record carries a marker
- **THEN** the response is a successful empty inventory with zero counts

### Requirement: Gap inventory page
<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:db3ca38a70f5c3cf7863c179eccec748228e5db8c8eaefac85c5a2f3041fead2 -->

The Lore page SHALL link to an inventory page showing the pending marker count. The shell header SHALL also offer an entry to the inventory page, beside the search entry, so the inventory stays reachable from every page (campaigns included); this entry SHALL show the pending marker count, and the count shown by either entry SHALL follow the DM's saves and deletions without a page reload: a refresh starts right after the stored write and cancels an inventory request still in flight, so the count never comes from a read that predates the write; while a refresh is pending or if it fails, the header entry SHALL show no count rather than the previous one. The page SHALL list the pending markers grouped by record, each entry linking to the record's reading view, and SHALL offer the type filter. Resolving a gap is the DM's edit — the page offers no resolution action and the application never completes a marked field. The inventory page SHALL NOT alter the sidebar contract of the shell.

<!-- /coderabbit-ai-generated:v1 -->

#### Scenario: Inventory reachable from the Lore page
- **WHEN** the DM activates the inventory link on the Lore page
- **THEN** the inventory page opens listing the pending markers grouped by record

#### Scenario: Inventory reachable from any page through the header
- **WHEN** the DM is on a campaign page and activates the header's inventory entry
- **THEN** the inventory page opens listing the pending markers grouped by record

#### Scenario: The count survives a request in flight at save time
- **WHEN** the inventory request of the header entry is still in flight and the DM saves a record
- **THEN** that request is cancelled and a new one starts, and the count comes from the new one

#### Scenario: A failed refresh hides the count
- **WHEN** the refresh of the pending count fails
- **THEN** the header entry stays reachable and shows no count

#### Scenario: The pending count follows saves
- **WHEN** the DM removes a marker from a record and saves
- **THEN** the pending count shown by the header entry updates without a page reload

#### Scenario: Entries lead to records
- **WHEN** the DM activates an inventory entry
- **THEN** the record's reading view opens

#### Scenario: Empty inventory state
- **WHEN** no record carries a pending marker
- **THEN** the inventory page displays an empty state rather than an empty list

#### Scenario: Empty category
- **WHEN** the DM filters the inventory on a type whose records carry no pending marker while other records do
- **THEN** the page says that this category has no pending marker, not that nothing is left to specify
