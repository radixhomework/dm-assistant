## MODIFIED Requirements

### Requirement: Slug pre-computed at creation
Record-creation forms SHALL pre-fill the slug from the title as the user types it: Unicode diacritics folded to ASCII, lowercased, non-alphanumeric runs collapsed to hyphens, trimmed. For a campaign, a chapter or a scene the pre-filled slug SHALL carry the type prefix of the hierarchy slug prefix rule. The pre-filled slug SHALL remain editable until the record is created; after creation the slug stays immutable per the records CRUD rule.

#### Scenario: Title drives the slug
- **WHEN** a user types a titled record's name in a creation form
- **THEN** the slug field pre-fills with the folded, hyphenated form of that title

#### Scenario: A hierarchy title drives a prefixed slug
- **WHEN** a user types "La Chute" in the creation form of a chapter
- **THEN** the slug field pre-fills `chapter-la-chute`

#### Scenario: Slug stays editable before creation
- **WHEN** the user edits the pre-filled slug before submitting
- **THEN** the edited slug is used for creation

## ADDED Requirements

### Requirement: Hierarchy slug prefix
The slug of a campaign, a chapter and a scene SHALL start with `campaign-`, `chapter-` and `scene-` respectively. The application service SHALL guarantee the prefix on every creation whatever adapter sends the record: a slug that lacks it is prefixed, one that already carries it is kept as is. Slugs created before the rule SHALL be brought under it by a migration that renames the record, and the mentions of a renamed record SHALL follow it — the mention table, the `@slug` text of the prose fields of the records that mention it, and the fields of the pending proposals — so no mention becomes a dead link. A prefixed slug already held by another record SHALL be disambiguated with a numeric suffix rather than refuse the migration.

#### Scenario: The service prefixes a bare slug
- **WHEN** a campaign is created with the slug `la-chute`
- **THEN** the record is stored with the slug `campaign-la-chute`

#### Scenario: An already prefixed slug is kept
- **WHEN** a chapter is created with the slug `chapter-la-chute`
- **THEN** the record is stored with that slug, with no doubled prefix

#### Scenario: A Lore record is not prefixed
- **WHEN** a place is created with the slug `la-chute`
- **THEN** the record is stored with the slug `la-chute`

#### Scenario: The migration prefixes an existing record and its mentions
- **WHEN** the migration runs on an instance holding a scene `la-scene` mentioned as `@la-scene` in a record's prose
- **THEN** the scene's slug becomes `scene-la-scene`, the mentioning record's prose reads `@scene-la-scene`, and its mention row targets the new slug

#### Scenario: The migration disambiguates a collision
- **WHEN** the migration would rename a chapter to a slug a Lore record already holds
- **THEN** the chapter takes that slug followed by `-2`, and the migration succeeds

### Requirement: Chapter and scene creation
The chapter and scene creation popup SHALL offer the title and the slug as the other creation forms do: the slug pre-filled from the title with its type prefix, editable until the record is created.

#### Scenario: The popup shows the slug
- **WHEN** the DM opens the chapter creation popup and types a title
- **THEN** the slug field is visible, pre-filled with the prefixed form of the title, and an edited value is the one used at creation
