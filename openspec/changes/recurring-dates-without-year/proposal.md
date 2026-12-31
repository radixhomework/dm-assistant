## Why

Three defects of the calendar date entry, reported by the DM (#37, #38, #39).

The keyboard shortcut of the prose editor reads a two-part `/a-b` as a year and a month, where the DM expects a month and a day (`/3-12` should mean the 12th of the third month); and it caps the month at 12 whatever the world calendar defines, so a calendar of fifteen months refuses its last three in the shortcut. The date picker refills the year field as soon as it is emptied, so the DM cannot clear it. And an Event's dates require a year: a recurring event — a season, an annual festival — has no year to give, and the save is refused.

## What Changes

- **Two parts mean month and day.** `/month-day` followed by a space inserts the date in the calendar's current year; `/year-month-day`, `/year-month` and `/year` keep their meaning (a leading minus sign marks a year form). The month is validated against the calendar definition's month count and the day against the month's length — generic 12 and 31 without a definition. Without a known current year the two-part form stays text.
- **The year field of the date picker can be emptied.** The current year is a default, adopted while the field is untouched; once the DM empties it, it stays empty until they type, and Insert refuses the empty field as before.
<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:8e92db479f98c7e0f5e0b2e8b91d2464a5d97e2e92ccd24c15132451348459c2 -->

- **An Event's dates can go without a year.** The start and end accept a month and optional day without a year when the Event has a recurrence. The overview reads a year-less start in the queried year and applies the recurrence interval. A period with a year-less endpoint can cross into the next year; the overview shows the part that falls in the queried year. The event sheet shows a year-less date at its own granularity.

<!-- /coderabbit-ai-generated:v1 -->
- **Documentation sync** — the spec statement that a recurrence without a start date is rejected goes: the code accepts it (it marks no day) and the DM raised no objection; the spec now says what the application does.
- **Out of scope**: a year-less date outside the Events template (prose date nodes keep their year); event types (#40).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `record-editor`: the keyboard-insertion scenario of the "Editorial blocks" requirement reads two parts as month and day, validates against the calendar definition and names the current-year rule.
<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:df45c1730902de6340ef4765b2f8918cde8c8e31f31a49239c56b338b2cd7b78 -->

- `world-calendar`: the "Events periods and recurrence" requirement accepts year-less dates bound to a recurrence and drops the no-start refusal; the "Event occurrence computation" requirement applies the recurrence interval to a year-less anchor and covers periods that cross into the next year.

<!-- /coderabbit-ai-generated:v1 -->

## Impact

- `app-web/src/editor/extensions.ts`, `app-web/src/editor/date-node.ts`, `app-web/src/editor/prose-editor.tsx` — the input rule reads the calendar definition; the two-part form.
- `app-web/src/editor/date-picker.tsx` — the touched year draft.
- `packages/schemas/src/templates/vocabulary.ts`, `packages/schemas/src/templates/world/events.ts` — the year-less date and the events' refinement.
- `app-web/src/calendar/occurrences.ts` — the year-less anchors.
- `app-web/src/components/event-sheet.tsx`, the `fr` and `en` catalogs — the year-less chip.
- Tests: the date node, the date picker, the schemas, the occurrences, the event sheet.
- `templates/world/chronicle/events.md` — the Start and End fields.
- Unchanged: the prose date node's canonical form, the API, the database.
