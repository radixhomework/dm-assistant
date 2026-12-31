## MODIFIED Requirements

### Requirement: Mentions with autocompletion
Typing `@` at a word start (preceded by space, punctuation, a single apostrophe or line start) SHALL open a debounced autocompletion searching record titles (optionally filtered by target template); selecting a result inserts a mention holding the target's slug and slug-charset typing. The single apostrophes accepted before the trigger SHALL be `'`, `’`, `‘`, `ʼ` and `´`. Mentions SHALL be parsed on save into the `mentions` table. At render time the mention SHALL display the target's current title — resolved dynamically, so renames follow without rewriting; a deleted target SHALL render as an explicitly marked dead link. Email-like text SHALL NOT become mentions.

#### Scenario: Autocomplete resolves by title
- **WHEN** the DM types `@gar` in the editor
- **THEN** records whose title contains "gar" are suggested and selecting one inserts a mention of that record's slug

#### Scenario: Mention survives a rename
- **WHEN** a mentioned record's title changes
- **THEN** every sheet rendering the mention displays the new title without editing the mentioning record

#### Scenario: Dead link marked
- **WHEN** the target record of a mention is deleted
- **THEN** the mention renders as an explicit dead link rather than plain text or a broken link

#### Scenario: Emails are not mentions
- **WHEN** a prose field contains an email address
- **THEN** no mention is parsed from it

#### Scenario: A trigger inside a word stays text
- **WHEN** a mention trigger directly follows a word character (a digit before `@choice`, a letter inside an address)
- **THEN** the whole sequence stays plain text at load, at edit and across the round-trip

#### Scenario: A trigger after an apostrophe opens the autocompletion
- **WHEN** the DM types `@` right after a single apostrophe (`l’@`, `d'@`) in a prose field
- **THEN** the autocompletion opens as it does after a space, and selecting a result inserts a mention that serializes and loads back with its apostrophe
