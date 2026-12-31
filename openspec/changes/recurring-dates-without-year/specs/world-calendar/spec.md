## MODIFIED Requirements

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

### Requirement: Events periods and recurrence
The Events template SHALL carry optional start and end dates and an optional recurrence `{unit: week | month | year, interval}` anchored on the start date. Start only SHALL mean a punctual event; start plus end SHALL mean a period. The start and the end MAY omit the year — a month with an optional day, no era — when the Event carries a recurrence; a year-less date without a recurrence, a month without a day outside a year-less date, an invalid unit and a non-positive interval SHALL be rejected. A recurrence without any date SHALL be accepted and mark no day.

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
The application SHALL compute the days covered by Events for a given world year, respecting the calendar definition's month lengths: punctual events (start), periods (inclusive start-to-end), and recurring events expanded from their start anchor by the recurrence interval, recurring periods repeating the period's day span at each occurrence. Only events resolvable to specific days SHALL mark days — an event whose dates lack day granularity (year or month alone) SHALL NOT mark days. A year-less start SHALL be read in the queried year: the recurrence SHALL expand from that anchor in both directions within the year, and a year-less end SHALL resolve in the year of each occurrence, so such an event marks the same days in every year. Computation SHALL be access-filtered like any record read.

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
