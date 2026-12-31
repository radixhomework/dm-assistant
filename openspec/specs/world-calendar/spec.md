# world-calendar Specification

## Purpose

Defines the world calendar: the per-world calendar configuration and its admin editor, the date value semantics shared by prose nodes and template fields, calendar date nodes in prose, and the Events template's period and recurrence data.

## Requirements

### Requirement: Calendar definition
The instance SHALL hold one calendar definition in `settings`: ordered months (name, number of days — the year length follows), a week (number of days), cycled day names, and a single moon (name, cycle in days). An administrator SHALL edit the definition from the admin panel; the calendar editor SHALL be unavailable to `dm` accounts. Intercalary days outside months are out of scope.

#### Scenario: Admin defines the calendar
- **WHEN** an administrator saves months, week and moon configuration
- **THEN** the definition persists in `settings` and drives every date control and rendering

#### Scenario: DM cannot edit the calendar
- **WHEN** a `dm` account opens the calendar editor
- **THEN** access is denied

### Requirement: Date values
A date SHALL be an optional era, a signed year (negatives allowed, no year 0), an optional month and an optional day. A year alone is valid; a month SHALL never appear without a year — save for the Events template, whose start and end accept the year-less date of the events periods and recurrence rule. Dates entered in forms and date nodes SHALL be validated against these rules.

#### Scenario: Partial dates allowed
- **WHEN** a date carries only a year
- **THEN** it is valid; when it carries a month without a year it is rejected

#### Scenario: Partial dates display at their own granularity
- **WHEN** a stored date carries only a year, or a year and a month
- **THEN** reading sheets render it with the matching format — the month parameter stays absent for a year-only date (era prefix included) — and never invent the missing parts

#### Scenario: No year zero
- **WHEN** a date is entered with year 0
- **THEN** it is rejected — the calendar counts from 1 (and −1) with no intervening zero

### Requirement: Calendar date nodes
The editor SHALL offer calendar date nodes in prose: insertion through a picker fed by the calendar definition, one canonical markdown representation, and round-trip fidelity through the round-trip harness. A complete date (year, month, day) SHALL render clickable; an incomplete date node SHALL render as plain, unclickable text.

#### Scenario: Date node round-trips
- **WHEN** a document containing date nodes is loaded and saved without edits
- **THEN** the stored markdown is byte-identical (canonical form)

#### Scenario: Complete dates are clickable
- **WHEN** a complete date renders on a sheet
- **THEN** it is presented as clickable, an incomplete one is not

### Requirement: Events periods and recurrence
Events SHALL accept optional start and end dates and an optional recurrence anchored on the start. Start alone defines a punctual event; start plus end defines a period. A date MAY omit its year only with a recurrence, and then requires a month and forbids an era. A day requires a month. Recurrence SHALL use week, month or year and a positive interval.

#### Scenario: Recurrence without dates
- **WHEN** an Event carries a recurrence but no dates
- **THEN** it is accepted and marks no day

#### Scenario: Dated month without a day
- **WHEN** an Event carries a date with a year and month but no day
- **THEN** the date is valid

#### Scenario: Period and punctual events
- **WHEN** an Event has a start only, or a start and an end
- **THEN** the data is accepted as a punctual event or a period respectively

#### Scenario: Recurrence validated
- **WHEN** an Event carries a recurrence with an invalid unit or a non-positive interval
- **THEN** the data is rejected

#### Scenario: A recurring event goes without a year
- **WHEN** an Event carries the recurrence `{unit: year, interval: 1}` and the start `{month: 3, day: 12}`
- **THEN** the data is accepted

#### Scenario: A date without a year requires a recurrence
- **WHEN** an Event carries a start `{month: 3, day: 12}` and no recurrence
- **THEN** the data is rejected on the start field

#### Scenario: A date without a year is a month
- **WHEN** an Event carries a start `{day: 12}` without a month, or a year-less start with an era
- **THEN** the data is rejected

### Requirement: Event occurrence computation
The application SHALL report the days in the queried year covered by Events, using the calendar's month lengths and the access rules for record reads. Punctual events mark their start day, periods include both endpoints, and recurrences repeat the start or period span at each interval. An event without day granularity SHALL NOT mark days.

#### Scenario: Recurrence anchored on a start without a year
- **WHEN** the start has no year
- **THEN** week and month recurrences expand in both directions from the start in the queried year; year recurrences follow their interval counted from year 1, skipping year 0

#### Scenario: Period with an endpoint without a year
- **WHEN** a day-resolvable period has an end without a year
- **THEN** resolve the end in the start year or, if it would precede the start, the next year
- **WHEN** only the start has no year
- **THEN** resolve the start in the end year or, if it would follow the end, the previous year
- **AND** in either case the recurrence repeats the resulting span, including any part of an earlier occurrence still in the queried year

#### Scenario: Reversed fully dated period
- **WHEN** the fully dated end precedes the fully dated start
- **THEN** the event marks no days

#### Scenario: Period marks every day
- **WHEN** an Event spans a start and an end with day granularity
- **THEN** every day of the inclusive span is reported as covered

#### Scenario: Recurring event expands within the year
- **WHEN** a weekly recurring Event (interval 1) starts in a previous year
- **THEN** its occurrences within the queried year are computed from the anchor, one per week

#### Scenario: Partial dates do not mark days
- **WHEN** an Event carries only a year (or a month without a day)
- **THEN** it covers no specific day and no day indicator is produced for it

#### Scenario: A year-less recurrence marks every year
- **WHEN** an Event recurs every year from the year-less start `{month: 3, day: 12}`
- **THEN** the 12th of the third month is covered in every queried year

#### Scenario: A year-less monthly recurrence covers the whole year
- **WHEN** an Event recurs every month from the year-less start `{month: 3, day: 5}`
- **THEN** the 5th of every month of the queried year is covered, the months before the anchor included

### Requirement: Year overview
The application SHALL offer a year overview page, reachable from the navigation for any authenticated account: every month of the calendar definition rendered for the selected world year (week structure from the definition), with navigation to the previous and next year. A day holding at least one computed event SHALL carry a visible indicator; activating an indicated day SHALL display, below the year overview, the list of the events covering that day, each linking to the event's record sheet. Before a calendar definition exists, the page SHALL show an explicit empty state.

#### Scenario: Year renders from the definition
- **WHEN** an authenticated account opens the year overview
- **THEN** all months of the calendar definition are rendered with their day counts and weekday structure, for the selected year

#### Scenario: Eventful day is indicated and lists its events
- **WHEN** a day is covered by at least one computed event and the DM activates that day
- **THEN** the area below the year overview lists every covering event, each linking to the event's record sheet

#### Scenario: Empty state before definition
- **WHEN** no calendar definition exists
- **THEN** the year overview shows an explicit prompt to define the calendar (admins) or an informational empty state (other accounts)

#### Scenario: Load failure shows an error with a retry
- **WHEN** the calendar definition or the events query fails
- **THEN** the page shows an explicit load error with a Retry action — the failure never renders as an empty year grid or as an undefined-calendar state
