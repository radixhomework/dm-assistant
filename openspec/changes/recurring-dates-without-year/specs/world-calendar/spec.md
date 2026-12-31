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

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:fb994e4cd0093231c20f01721ecc36a379176f57fb0db0915c2c52a992fb7f59 -->

### Requirement: Events periods and recurrence
Events SHALL accept optional start and end dates and an optional recurrence anchored on the start. Start alone defines a punctual event; start plus end defines a period. A date MAY omit its year only with a recurrence, and then requires a month and forbids an era. A day requires a month. Recurrence SHALL use week, month or year and a positive interval.

#### Scenario: Recurrence without dates
- **WHEN** an Event carries a recurrence but no dates
- **THEN** it is accepted and marks no day

#### Scenario: Dated month without a day
- **WHEN** an Event carries a date with a year and month but no day
- **THEN** the date is valid

<!-- /coderabbit-ai-generated:v1 -->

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

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:9cfb04bda2afaa1e2924d2b09f7eaa67389bdabcc1724300e86594b21fe65ee3 -->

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

<!-- /coderabbit-ai-generated:v1 -->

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
