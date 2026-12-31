## ADDED Requirements

### Requirement: SRD skill labels are translated
The mastered skills of a Statistics block SHALL display through the i18n catalogs in both UI languages — in the add-skill select, in the edit rows (label and accessible name of the modifier input) and on the reading sheets. The stored name of a skill SHALL NOT change: a name the catalogs do not know is displayed as stored.

#### Scenario: A skill reads in the UI language
- **WHEN** a Statistics block carries the skill `Acrobatics` and the UI language is French
- **THEN** the edit row, the add-skill select and the reading sheet display its French label, and the saved record still stores `Acrobatics`

#### Scenario: An unknown skill name stays as stored
- **WHEN** a stored skill name has no catalog label
- **THEN** every view displays the stored name

### Requirement: Unordered pick lists sort alphabetically
A pick list whose values carry no intrinsic order SHALL list them alphabetically by their displayed label in the active UI language, and SHALL re-sort when the UI language changes. The picked values SHALL be stored and displayed in the order the DM picked them — only the pick lists are sorted.

#### Scenario: Creature types sort by label
- **WHEN** the DM opens the Type select of a Statistics block
- **THEN** the creature types appear in alphabetical order of their labels in the UI language

#### Scenario: Damage types and conditions sort wherever they are offered
- **WHEN** the DM opens the damage-type pick list of the Immunities, Resistances or Vulnerabilities, or the conditions pick list of the Immunities
- **THEN** its entries appear in alphabetical order of their labels in the UI language, already-picked entries left out as before

#### Scenario: Place types sort by label
- **WHEN** the DM opens the Place type select
- **THEN** the values appear in alphabetical order of their labels in the UI language

#### Scenario: Picked values keep their order
- **WHEN** the DM picks `Force` then `Acide` as resistances
- **THEN** the chips and the reading sheet list them in that order

#### Scenario: Ordered lists keep their order
- **WHEN** the DM opens the Size, Rarity, Alignment or Play status select
- **THEN** the values appear in the template's order, not alphabetically
