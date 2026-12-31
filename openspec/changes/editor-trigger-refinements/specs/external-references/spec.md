## MODIFIED Requirements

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
