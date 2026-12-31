/**
 * "Events" template schema — world perimeter (Chronicle category); the
 * Events records are the calendar registry.
 *
 * Source of truth: templates/world/chronicle/events.md. start/end are
 * calendar dates — both set means a period, start alone a punctual event;
 * recurrence is anchored on the start date. A recurring event may go
 * without a year: its start and end then carry a month and an optional
 * day (`yearlessDateSchema`), read in every year — a date without a year
 * requires a recurrence. Day-by-day occurrence computation for the year
 * overview lives in the calendar module.
 */

import { assetField, proseField, refMany, refOne, template } from "../factory.js";
import { eventDateSchema, recurrenceSchema } from "../vocabulary.js";

export const events = template(
  {
    illustration: assetField,
    start: eventDateSchema.optional(),
    end: eventDateSchema.optional(),
    recurrence: recurrenceSchema.optional(),
    public_description: proseField,
    private_description: proseField,
  },
  {
    origin: refOne(["places", "nations", "natural-landmarks"]),
    geography: refMany(["places", "nations", "natural-landmarks"]),
    characters: refMany("characters-and-entities"),
    events: refMany("events"),
  },
  // A date without a year belongs to no year: only a recurrence gives it
  // occurrences. The issue names the date's key.
  (value, ctx) => {
    if (value.recurrence !== undefined) return;
    for (const key of ["start", "end"] as const) {
      const date = value[key];
      if (typeof date === "object" && date !== null && !("year" in date)) {
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: "a date without a year requires a recurrence",
        });
      }
    }
  },
);
