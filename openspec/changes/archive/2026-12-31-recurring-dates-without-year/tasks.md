Implementation on one branch, `feat/recurring-dates-without-year`, opened as a PR.

## 1. The keyboard shortcut (#37)

- [x] 1.1 `app-web/src/editor/extensions.ts`: `buildExtensions(options?)` takes a calendar reader and configures `CalendarDateNode` with it; the bare call is unchanged. Verify: the round-trip suite stays byte-for-byte.
- [x] 1.2 `app-web/src/editor/date-node.ts`: the shape rule (three parts, a leading minus, two parts, one part), the month count and month length of the definition, the current year of the two-part form. Verify: `date-node.test.tsx` covers `/3-12` (month and day in the current year), `/842-3-12`, `/-1200-7`, `/842`, a 15-month definition accepting `/842-13-20` and refusing `/842-16-1`, a 30-day month refusing `/842-1-31`, and the two-part form staying text without a current year.
- [x] 1.3 `app-web/src/editor/prose-editor.tsx` passes the definition through a getter. Verify: an editor mounted with a definition converts `/13-5` after the definition arrives.

## 2. The date picker (#38)

- [x] 2.1 `app-web/src/editor/date-picker.tsx`: the touched year draft. Verify: `date-picker.test.tsx` empties the year, asserts it stays empty, asserts Insert refuses with the existing message, types a year and asserts Insert uses it; the late-arrival test still passes.

## 3. The year-less dates (#39)

- [x] 3.1 `packages/schemas/src/templates/vocabulary.ts`: `yearlessDateSchema` and `eventDateSchema`; `events.ts` accepts it on `start` and `end` and refuses a year-less date without a recurrence. Verify: `registry.test.ts` covers the accepted recurring year-less start and period, the refusal without a recurrence (issue on the date's key), the refusal of a day without a month and of an era, and the dated forms unchanged.
- [x] 3.2 `app-web/src/calendar/occurrences.ts`: the year-reading resolution and the two-way walk. Verify: `occurrences.test.ts` covers the yearly, monthly (whole year) and weekly year-less recurrences, a year-less period, a year-less end after a dated start, and the dated cases unchanged.
- [x] 3.3 `app-web/src/components/event-sheet.tsx` and the catalogs: `calendar.formatDayNoYear` and `calendar.formatMonthNoYear` in `fr` and `en`; the chip of a year-less date. Verify: `event-sheet.test.tsx` renders a year-less period; `parity.test.ts` is green.
- [x] 3.4 `templates/world/chronicle/events.md`: the Start and End fields may go without a year for a recurring event.
