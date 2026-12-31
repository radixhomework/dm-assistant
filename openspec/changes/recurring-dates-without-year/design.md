## Context

The date input rule (`CalendarDateNode.addInputRules`) parses `/a[-b[-c]]` as year, month, day and validates the month against a hard-coded 12 and the day against 31. `DatePickerPanel` seeds its year field with the definition's current year and an effect refills the field whenever it is empty. `calendarDateSchema` requires a year; the Events template uses it for `start` and `end`.

## Goals / Non-Goals

- Goals: `/month-day`; the calendar's month count in the shortcut; a clearable year field; year-less dates for recurring events, read in every year.
- Non-Goals: a year-less date elsewhere; a date node without a year; changing the canonical `[[date:Y-M-D]]`.

## Decisions

1. **The forms of the shortcut, by their shape.** Three parts: year, month, day. Two parts with a leading minus sign: year and month (a negative year cannot be a month). Two parts without one: month and day, in the calendar's current year — the same default the date picker gives its year field. One part: a year. Without a current year (no definition yet) the two-part form stays text, as an invalid date does.
2. **The rule reads the calendar.** `buildExtensions` takes an optional calendar reader (a getter, because the definition arrives after the editor mounts) that `CalendarDateNode` consults: the month count and each month's length replace the hard-coded 12 and 31; without a definition the generic bounds stay. The round-trip harness calls `buildExtensions()` bare.
3. **A year-less date is a second date shape.** `yearlessDateSchema` is a month with an optional day, strict; the Events template's `start` and `end` accept either shape, and a refinement refuses a year-less date when the record carries no recurrence (issue on the date's key). The prose node and the other templates keep `calendarDateSchema`.
4. **A year-less anchor is read in the queried year.** In `occurrences.ts` a date resolves through a function of the year: a dated date resolves to its own year only, a year-less one to the year it is given. The anchor of a year-less start is taken in the queried year, and the recurrence walks the steps in both directions (0, 1, −1, 2, −2…) so a monthly recurrence marks January too; the walk is bounded by the year's length in days over the smallest step. The end of an occurrence resolves in the year of that occurrence, so a period between two year-less dates spans the same days every year.
5. **The year field is touched or not.** `DatePickerPanel` keeps a `touched` flag: the effect adopts the current year only while the field is untouched; emptying it marks it touched, and Insert refuses the empty field with the existing message.
6. **The sheet shows what is stored.** The event sheet renders a year-less date with two catalog formats, `calendar.formatDayNoYear` and `calendar.formatMonthNoYear` (both languages), never inventing a year.

## Risks / Trade-offs

- **A two-part positive date is a month and a day.** `/3-12` means the 12th of the third month of the current year. A positive year with a month and no day is no longer reachable from the shortcut; the date picker inserts it. This is the inversion #37 asks for.
- **A recurrence without any date marks nothing.** It was already so; the spec now says it instead of refusing it.

## Migration Plan

None: no schema change, no API change; existing events are all the more valid under the widened schema.

## Open Questions

None.
