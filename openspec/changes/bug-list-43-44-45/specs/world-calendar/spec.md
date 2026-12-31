## MODIFIED Requirements

### Requirement: Date values
A date SHALL be an optional era, a signed year (negatives allowed, no year 0), an optional month and an optional day. A year alone is valid; a month SHALL never appear without a year — save for the Events template, whose start and end accept the year-less date of the events periods and recurrence rule, and for prose date nodes, which accept a year-less month with an optional day. Dates entered in forms and date nodes SHALL be validated against these rules.

#### Scenario: Partial dates allowed
- **WHEN** a date carries only a year
- **THEN** it is valid; when it carries a month without a year it is rejected

#### Scenario: Partial dates display at their own granularity
- **WHEN** a stored date carries only a year, or a year and a month
- **THEN** reading sheets render it with the matching format — the month parameter stays absent for a year-only date (era prefix included) — and never invent the missing parts

#### Scenario: No year zero
- **WHEN** a date is entered with year 0
- **THEN** it is rejected — the calendar counts from 1 (and −1) with no intervening zero

#### Scenario: A date node goes without a year
- **WHEN** a prose date node carries a month and a day, or a month alone, without a year
- **THEN** it is valid and displays its month and day without inventing a year

### Requirement: Calendar date nodes
The editor SHALL offer calendar date nodes in prose: insertion through a picker fed by the calendar definition, one canonical markdown representation per shape — dated `[[date:Y-M-D]]` and year-less `[[date:--M-D]]` (month and day optional, zero-padded) — and round-trip fidelity through the round-trip harness. A complete date (year, month, day) SHALL render clickable; an incomplete date node, a year-less one included, SHALL render as plain, unclickable text.

#### Scenario: Date node round-trips
- **WHEN** a document containing date nodes is loaded and saved without edits
- **THEN** the stored markdown is byte-identical (canonical form)

#### Scenario: Complete dates are clickable
- **WHEN** a complete date renders on a sheet
- **THEN** it is presented as clickable, an incomplete one is not

#### Scenario: A year-less date node round-trips
- **WHEN** a document containing `[[date:--03-12]]` and `[[date:--07]]` is loaded and saved without edits, and a year-less node is inserted then saved
- **THEN** the stored markdown carries exactly the canonical year-less form, and a dated node such as `[[date:-120-07]]` is still read as the year −120, month 7
