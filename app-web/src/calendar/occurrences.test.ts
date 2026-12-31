import { describe, expect, it } from "vitest";
import { dayOccurrences, type EventInput, type EventRef } from "./occurrences.js";
import type { CalendarSettings } from "@dm/schemas";

/** Two-month test calendar: M1 30 days, M2 31 days; 8-day weeks. */
const calendar: CalendarSettings = {
  months: [
    { name: "M1", days: 30 },
    { name: "M2", days: 31 },
  ],
  week: { days: 8 },
  dayNames: ["d1", "d2", "d3", "d4", "d5", "d6", "d7", "d8"],
  moon: { name: "Lune", cycleDays: 29 },
  currentYear: 842,
};

function event(
  slug: string,
  fields: EventInput["fields"],
): EventInput {
  return { id: `id-${slug}`, slug, title: slug, fields };
}

describe("dayOccurrences", () => {
  it("marks a punctual start", () => {
    const result = dayOccurrences(
      [event("fete", { start: { year: 842, month: 1, day: 5 } })],
      calendar,
      842,
    );
    expect([...result.keys()]).toEqual(["1-5"]);
    expect(result.get("1-5")).toEqual([{ id: "id-fete", slug: "fete", title: "fete" }]);
  });

  it("marks inclusive periods across months", () => {
    const result = dayOccurrences(
      [event("fete", { start: { year: 842, month: 1, day: 29 }, end: { year: 842, month: 2, day: 2 } })],
      calendar,
      842,
    );
    expect([...result.keys()].sort()).toEqual(["1-29", "1-30", "2-1", "2-2"]);
  });

  it("expands monthly recurrences into the queried year", () => {
    const result = dayOccurrences(
      [event("marche", { start: { year: 841, month: 1, day: 5 }, recurrence: { unit: "month", interval: 1 } })],
      calendar,
      842,
    );
    expect([...result.keys()].sort()).toEqual(["1-5", "2-5"]);
  });

  it("expands weekly recurrences with calendar-aware weeks", () => {
    // 8-day weeks, interval 2 → every 16 days: 1-1, 1-17, 2-3, 2-19.
    const result = dayOccurrences(
      [event("marche", { start: { year: 842, month: 1, day: 1 }, recurrence: { unit: "week", interval: 2 } })],
      calendar,
      842,
    );
    expect([...result.keys()].sort()).toEqual(["1-1", "1-17", "2-19", "2-3"]);
  });

  it("repeats the start's span for recurring periods", () => {
    const result = dayOccurrences(
      [
        event("foire", {
          start: { year: 842, month: 1, day: 10 },
          end: { year: 842, month: 1, day: 12 },
          recurrence: { unit: "month", interval: 1 },
        }),
      ],
      calendar,
      842,
    );
    expect([...result.keys()].sort()).toEqual(["1-10", "1-11", "1-12", "2-10", "2-11", "2-12"]);
  });

  it("does not drift clamped days: day-31 monthly returns to day 31", () => {
    // A calendar whose first month has 31 days: the month-2 occurrence
    // (30-day month) clamps to day 30, but the month-3 occurrence
    // computes from the anchor and returns to day 31.
    const longMonthCalendar: CalendarSettings = {
      months: [
        { name: "L1", days: 31 },
        { name: "L2", days: 30 },
      ],
      week: { days: 8 },
      dayNames: ["d1", "d2", "d3", "d4", "d5", "d6", "d7", "d8"],
      moon: { name: "Lune", cycleDays: 29 },
      currentYear: 842,
    };
    const year842 = dayOccurrences(
      [event("mensuel", { start: { year: 842, month: 1, day: 31 }, recurrence: { unit: "month", interval: 1 } })],
      longMonthCalendar,
      842,
    );
    expect([...year842.keys()].sort()).toEqual(["1-31", "2-30"]);
    // Year 843's first occurrence computes from the anchor: day 31 again,
    // proving a clamped month never drifts the recurrence.
    const year843 = dayOccurrences(
      [event("mensuel", { start: { year: 842, month: 1, day: 31 }, recurrence: { unit: "month", interval: 1 } })],
      longMonthCalendar,
      843,
    );
    expect([...year843.keys()].sort()).toEqual(["1-31", "2-30"]);
  });

  it("leaves partial dates unmarked", () => {
    const result = dayOccurrences(
      [
        event("an", { start: { year: 842 } }),
        event("saison", { start: { year: 842, month: 2 } }),
      ],
      calendar,
      842,
    );
    expect(result.size).toBe(0);
  });

  it("clamps cross-year periods to the queried year", () => {
    const result = dayOccurrences(
      [event("hiver", { start: { year: 841, month: 2, day: 30 }, end: { year: 842, month: 1, day: 2 } })],
      calendar,
      842,
    );
    expect([...result.keys()].sort()).toEqual(["1-1", "1-2"]);
  });

  it("does not turn a reversed fully dated period into a punctual event", () => {
    const result = dayOccurrences(
      [event("hiver", {
        start: { year: 842, month: 2, day: 29 },
        end: { year: 842, month: 1, day: 2 },
      })],
      calendar,
      842,
    );
    expect(result.size).toBe(0);
  });

  it("keeps continuous spans across the missing year 0", () => {
    // −1-02-30 → 1-01-01 spans exactly two days (no year 0 between them).
    const result = dayOccurrences(
      [event("renaissance", { start: { year: -1, month: 2, day: 30 }, end: { year: 1, month: 1, day: 2 } })],
      calendar,
      1,
    );
    expect([...result.keys()].sort()).toEqual(["1-1", "1-2"]);
  });

  it("skips events without a start", () => {
    const result = dayOccurrences([event("fantome", {})], calendar, 842);
    expect(result.size).toBe(0);
  });

  it("lists several events on the same day without duplicates", () => {
    const result = dayOccurrences(
      [
        event("a", { start: { year: 842, month: 1, day: 5 } }),
        event("b", { start: { year: 842, month: 1, day: 5 } }),
      ],
      calendar,
      842,
    );
    expect(result.get("1-5")).toEqual([
      { id: "id-a", slug: "a", title: "a" },
      { id: "id-b", slug: "b", title: "b" },
    ]);
  });
});

describe("dayOccurrences with dates without a year (DM issue #39)", () => {
  const slugs = (result: Map<string, EventRef[]>) => [...result.keys()].sort();

  it("reads a yearly recurrence in every queried year", () => {
    const fields: EventInput["fields"] = {
      start: { month: 1, day: 5 },
      recurrence: { unit: "year", interval: 1 },
    };
    for (const year of [842, 900, 1, -3]) {
      const result = dayOccurrences([event("saison", fields)], calendar, year);
      expect(slugs(result), String(year)).toEqual(["1-5"]);
    }
  });

  it("phases a yearly recurrence of several years from year 1", () => {
    const fields: EventInput["fields"] = {
      start: { month: 1, day: 5 },
      recurrence: { unit: "year", interval: 2 },
    };
    expect(slugs(dayOccurrences([event("saison", fields)], calendar, 1))).toEqual(["1-5"]);
    expect(dayOccurrences([event("saison", fields)], calendar, 2).size).toBe(0);
    expect(slugs(dayOccurrences([event("saison", fields)], calendar, 3))).toEqual(["1-5"]);
    // No year 0: -1 is one step from year 1.
    expect(dayOccurrences([event("saison", fields)], calendar, -1).size).toBe(0);
  });

  it("covers the whole year with a monthly recurrence, the months before the anchor included", () => {
    const result = dayOccurrences(
      [event("plenilune", { start: { month: 2, day: 5 }, recurrence: { unit: "month", interval: 1 } })],
      calendar,
      842,
    );
    expect(slugs(result)).toEqual(["1-5", "2-5"]);
  });

  it("covers the whole year with a weekly recurrence, on the calendar's weeks", () => {
    const result = dayOccurrences(
      [event("marche", { start: { month: 1, day: 1 }, recurrence: { unit: "week", interval: 1 } })],
      calendar,
      842,
    );
    // Eight-day weeks from the first day of a 61-day year (M1 30, M2 31).
    expect(slugs(result)).toEqual(["1-1", "1-17", "1-25", "1-9", "2-11", "2-19", "2-27", "2-3"]);
  });

  it("spans a year-less period on the same days every year", () => {
    const fields: EventInput["fields"] = {
      start: { month: 1, day: 29 },
      end: { month: 2, day: 2 },
      recurrence: { unit: "year", interval: 1 },
    };
    for (const year of [842, 1200]) {
      const result = dayOccurrences([event("saison", fields)], calendar, year);
      expect(slugs(result), String(year)).toEqual(["1-29", "1-30", "2-1", "2-2"]);
      // Every day carries the event once.
      expect([...result.values()].flat()).toHaveLength(4);
    }
  });

  it("follows a dated start into every year with a year-less end", () => {
    const fields: EventInput["fields"] = {
      start: { year: 842, month: 1, day: 29 },
      end: { month: 2, day: 2 },
      recurrence: { unit: "year", interval: 1 },
    };
    expect(slugs(dayOccurrences([event("saison", fields)], calendar, 842))).toEqual([
      "1-29", "1-30", "2-1", "2-2",
    ]);
    // The occurrence of 843 spans against its own year.
    expect(slugs(dayOccurrences([event("saison", fields)], calendar, 843))).toEqual([
      "1-29", "1-30", "2-1", "2-2",
    ]);
  });

  it("carries a year-less period into the next year without shifting its recurrence", () => {
    const events = [event("saison", {
      start: { month: 2, day: 29 },
      end: { month: 1, day: 2 },
      recurrence: { unit: "year", interval: 2 },
    })];
    expect(slugs(dayOccurrences(events, calendar, 1))).toEqual(["2-29", "2-30", "2-31"]);
    expect(slugs(dayOccurrences(events, calendar, 2))).toEqual(["1-1", "1-2"]);
  });

  it("uses a dated end to measure and repeat a year-less start's period", () => {
    const events = [event("saison", {
      start: { month: 1, day: 29 },
      end: { year: 842, month: 2, day: 2 },
      recurrence: { unit: "year", interval: 1 },
    })];
    for (const year of [842, 843]) {
      expect(slugs(dayOccurrences(events, calendar, year))).toEqual(["1-29", "1-30", "2-1", "2-2"]);
    }
  });

  it("marks no day for a year-less month without a day, or without a recurrence", () => {
    const monthOnly = dayOccurrences(
      [event("saison", { start: { month: 2 }, recurrence: { unit: "year", interval: 1 } })],
      calendar,
      842,
    );
    expect(monthOnly.size).toBe(0);
    // The template refuses this record; the computation tolerates it.
    const noRecurrence = dayOccurrences([event("saison", { start: { month: 2, day: 5 } })], calendar, 842);
    expect(noRecurrence.size).toBe(0);
  });
});
