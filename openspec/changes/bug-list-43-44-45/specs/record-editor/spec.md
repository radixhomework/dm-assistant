## MODIFIED Requirements

### Requirement: Editorial blocks
The editor SHALL offer the editorial blocks the DM requested: a **dice node** storing a formula (`[[dice:3d6+2]]`) and rendered with its round-down stat-block average, plus the `:::paraphrase` and `:::develop` fenced-container blocks flagging imported passages to rephrase or expand. All of them SHALL be visibly styled per the DM's palette (dice blue, paraphrase gray, develop yellow, attention red) in both modes and SHALL round-trip byte-for-byte.

#### Scenario: Dice node renders its average
- **WHEN** the DM inserts the dice node `[[dice:3d6+2]]`
- **THEN** the reading and editing views display the formula with its round-down average (12)

#### Scenario: Dice and dates insert from the keyboard
- **WHEN** the DM types a dice formula (`&1d10+4`) in a prose field, followed by a space
- **THEN** the pattern converts into the dice node — the terminating space is kept — and an invalid or guarded pattern (a formula at zero, a slash preceded by a digit) stays as typed text
- **WHEN** the DM types a calendar date in a prose field, followed by a space
- **THEN** `/year-month-day`, `/year-month` (a negative year) and `/year` insert the dated node, and `/month-day` inserts a year-less date node (month and day, no year inherited) — the terminating space is kept. The month SHALL be validated against the calendar definition's month count and the day against the month's length (12 and 31 without a definition). A month beyond the definition, a day beyond its month, a slash preceded by a digit or year 0 leave the pattern as typed text

#### Scenario: The date picker inserts a year-less date
- **WHEN** the DM empties the year field of the date picker, chooses a month (and optionally a day) and inserts
- **THEN** a year-less date node is inserted
- **WHEN** neither a year nor a month is given
- **THEN** Insert refuses with a message naming the year and the month as the ways out, and nothing is inserted

#### Scenario: Editorial blocks round-trip
- **WHEN** a document carrying `:::paraphrase` and `:::develop` blocks is loaded and saved without edits
- **THEN** the stored markdown is byte-identical (canonical form)
