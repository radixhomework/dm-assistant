import type { CalendarSettings, EventDate, Recurrence, YearlessDate } from "@dm/schemas";

/**
 * Event occurrence computation over the world calendar (records-editor
 * decision 12): pure, calendar-aware (variable month lengths, weeks of
 * any length), clamped to the queried year. Only day-resolvable events
 * mark days — partial dates (year or year+month only) stay unmarked, a
 * recorded limitation.
 *
 * A date without a year (an Event's month and optional day, DM issue
 * #39) is read relative to the queried year and the recurrence interval.
 */

/** A day-resolvable calendar point: 1-based month/day into the definition. */
type Point = { year: number; month: number; day: number };

/**
 * Numeric year coordinate without the missing year 0: 1→0, 2→1, −1→−1 —
 * no gap, so day spans across the −1/1 boundary stay continuous.
 */
function yearCoord(year: number): number {
  return year > 0 ? year - 1 : year;
}

function yearFromCoord(coord: number): number {
  return coord >= 0 ? coord + 1 : coord;
}

function yearLength(calendar: CalendarSettings): number {
  return calendar.months.reduce((sum, month) => sum + month.days, 0);
}

function monthDays(calendar: CalendarSettings, month: number): number {
  return calendar.months[month - 1]?.days ?? 1;
}

/** Absolute day number on the calendar timeline (era-agnostic). */
function absoluteDay(point: Point, calendar: CalendarSettings): number {
  const monthsBefore = calendar.months
    .slice(0, point.month - 1)
    .reduce((sum, month) => sum + month.days, 0);
  return yearCoord(point.year) * yearLength(calendar) + monthsBefore + point.day;
}

/** Absolute day number of a full date — exposed for the moon cycle
 * display in the year overview. */
export function absoluteDayIndex(
  year: number,
  month: number,
  day: number,
  calendar: CalendarSettings,
): number {
  return absoluteDay({ year, month, day }, calendar);
}

function addDays(point: Point, days: number, calendar: CalendarSettings): Point {
  const yLen = yearLength(calendar);
  const abs = absoluteDay(point, calendar) + days;
  let coord = Math.floor(abs / yLen);
  let remainder = abs - coord * yLen;
  if (remainder === 0) {
    // Day 0 does not exist: this is the last day of the previous year.
    coord -= 1;
    remainder = yLen;
  }
  for (let index = 0; index < calendar.months.length; index += 1) {
    const length = calendar.months[index].days;
    if (remainder <= length) {
      return { year: yearFromCoord(coord), month: index + 1, day: remainder };
    }
    remainder -= length;
  }
  // Unreachable: the remainder always lands inside a month.
  const last = calendar.months.length;
  return { year: yearFromCoord(coord), month: last, day: monthDays(calendar, last) };
}

/** Steps a point forward by unit × interval (calendar-aware). */
function advance(
  point: Point,
  unit: Recurrence["unit"],
  interval: number,
  calendar: CalendarSettings,
): Point {
  if (unit === "week") {
    return addDays(point, calendar.week.days * interval, calendar);
  }
  if (unit === "year") {
    const coord = yearCoord(point.year) + interval;
    return {
      year: yearFromCoord(coord),
      month: point.month,
      day: Math.min(point.day, monthDays(calendar, point.month)),
    };
  }
  // Month: step the flat month index, clamping the day to the target month.
  const monthsTotal = calendar.months.length;
  const flat = yearCoord(point.year) * monthsTotal + (point.month - 1) + interval;
  const coord = Math.floor(flat / monthsTotal);
  const month = (((flat % monthsTotal) + monthsTotal) % monthsTotal) + 1;
  return {
    year: yearFromCoord(coord),
    month,
    day: Math.min(point.day, monthDays(calendar, month)),
  };
}

/**
 * Only full (year, month, day) dates inside the defined months resolve.
 * A dated date resolves in its own year only; a year-less one in the
 * year it is given.
 */
function dateToPoint(date: EventDate, calendar: CalendarSettings, year: number): Point | null {
  if (date.month === undefined || date.day === undefined) return null;
  if (date.year !== undefined && date.year !== year) return null;
  if (date.month < 1 || date.month > calendar.months.length) return null;
  if (date.day > monthDays(calendar, date.month)) return null;
  return { year, month: date.month, day: date.day };
}

/** An Event date that carries no year (a recurring event's month and day). */
function isYearless(date: EventDate | undefined): date is YearlessDate {
  return date !== undefined && date.year === undefined;
}

/** Positive modulus: the phase of a negative year reads like a positive one. */
function mod(value: number, divisor: number): number {
  return ((value % divisor) + divisor) % divisor;
}

/**
 * A missing year resolves next to the dated endpoint (or in the anchor's
 * year if both are year-less), crossing a year boundary if needed to keep
 * the end on or after the start. A reversed fully dated period has no span.
 */
function spanOf(
  anchor: Point,
  end: EventDate | undefined,
  calendar: CalendarSettings,
  yearlessStart = false,
): number {
  if (!end) return 0;
  const endPoint = dateToPoint(end, calendar, end.year ?? anchor.year);
  if (!endPoint) return 0;
  const startPoint = yearlessStart ? { ...anchor, year: endPoint.year } : anchor;
  const span = absoluteDay(endPoint, calendar) - absoluteDay(startPoint, calendar);
  return span < 0 && (yearlessStart || isYearless(end)) ? span + yearLength(calendar) : span;
}

export type EventRef = { id: string; slug: string; title: string };

export type EventInput = {
  id: string;
  slug: string;
  title: string;
  fields: {
    start?: EventDate;
    end?: EventDate;
    recurrence?: Recurrence;
  };
};

/** One event's occurrences, added day by day through the add callback. */
function collectEvent(
  event: EventInput,
  calendar: CalendarSettings,
  window: { year: number; startAbs: number; endAbs: number },
  add: (point: Point, ref: EventRef) => void,
): void {
  const ref: EventRef = { id: event.id, slug: event.slug, title: event.title };
  const start = event.fields.start;
  const end = event.fields.end;
  const recurrence = event.fields.recurrence;
  if (!start) return;

  if (isYearless(start)) {
    collectYearless({ anchor: start, end, recurrence, ref, calendar, window, add });
    return;
  }

  const anchor = dateToPoint(start, calendar, start.year);
  if (!anchor) return;
  const span = spanOf(anchor, end, calendar);
  if (span < 0) return;
  if (!recurrence) {
    addRange(anchor, span, ref, calendar, add);
    return;
  }
  // Anchored on the start: occurrence n is start advanced by
  // interval × n — computed from the anchor each time so a clamped day
  // (day 31 in a 30-day month) never drifts. The walk stops at the
  // first occurrence past the year window, so it terminates.
  for (let step = 0; ; step += 1) {
    const occurrence = advance(
      anchor,
      recurrence.unit,
      recurrence.interval * step,
      calendar,
    );
    const occurrenceStart = absoluteDay(occurrence, calendar);
    if (occurrenceStart > window.endAbs) break;
    if (occurrenceStart + span >= window.startAbs) {
      addRange(occurrence, span, ref, calendar, add);
    }
  }
}

/**
 * A recurring event anchored on a date without a year (DM issue #39): the
 * anchor is read in the queried year. A dated end gives the span a
 * reference year without changing the recurrence's phase.
 */
function collectYearless(input: {
  anchor: EventDate;
  end: EventDate | undefined;
  recurrence: Recurrence | undefined;
  ref: EventRef;
  calendar: CalendarSettings;
  window: { year: number; startAbs: number; endAbs: number };
  add: (point: Point, ref: EventRef) => void;
}): void {
  const { anchor, end, recurrence, ref, calendar, window, add } = input;
  // The template refuses a year-less date without a recurrence; nothing
  // marks a day without one here either.
  if (!recurrence) return;
  const point = dateToPoint(anchor, calendar, window.year);
  if (!point) return;
  const span = spanOf(point, end, calendar, true);

  if (recurrence.unit === "year") {
    // The anchor is re-read in every year, so stepping by years from it
    // means nothing: the interval phases the years, counted from year 1.
    const previous = advance(point, "year", -1, calendar);
    if (mod(yearCoord(previous.year), recurrence.interval) === 0 &&
        absoluteDay(previous, calendar) + span >= window.startAbs) {
      addRange(previous, span, ref, calendar, add);
    }
    if (mod(yearCoord(point.year), recurrence.interval) === 0) {
      addRange(point, span, ref, calendar, add);
    }
    return;
  }
  // Weeks and months: the walk covers the whole year — the occurrences
  // before the anchor's date included, so a monthly recurrence marks the
  // first months too. Include starts before the window that overlap it.
  // Bounded by the year's length plus the span in days: two
  // occurrences are at least one day apart.
  const stepDays =
    recurrence.unit === "week" ? calendar.week.days * recurrence.interval : recurrence.interval;
  const reach = Math.ceil((yearLength(calendar) + span) / stepDays) + 1;
  for (let step = -reach; step <= reach; step += 1) {
    const occurrence = advance(point, recurrence.unit, recurrence.interval * step, calendar);
    const occurrenceStart = absoluteDay(occurrence, calendar);
    if (occurrenceStart > window.endAbs) continue;
    if (occurrenceStart + span >= window.startAbs) {
      addRange(occurrence, span, ref, calendar, add);
    }
  }
}

function addRange(
  from: Point,
  spanDays: number,
  ref: EventRef,
  calendar: CalendarSettings,
  add: (point: Point, ref: EventRef) => void,
): void {
  for (let offset = 0; offset <= spanDays; offset += 1) {
    add(addDays(from, offset, calendar), ref);
  }
}

/**
 * Days of the queried year that carry at least one event occurrence,
 * keyed "month-day" (1-based). Periods mark their inclusive day span,
 * recurrences repeat the start's span from the anchor forward, all
 * clamped to the year.
 */
export function dayOccurrences(
  events: EventInput[],
  calendar: CalendarSettings,
  year: number,
): Map<string, EventRef[]> {
  const result = new Map<string, EventRef[]>();
  const lastMonth = calendar.months.length;
  const window = {
    year,
    startAbs: absoluteDay({ year, month: 1, day: 1 }, calendar),
    endAbs: absoluteDay(
      { year, month: lastMonth, day: monthDays(calendar, lastMonth) },
      calendar,
    ),
  };
  const add = (point: Point, ref: EventRef): void => {
    if (point.year !== year) return; // clamp: only the queried year's days
    const key = `${point.month}-${point.day}`;
    const list = result.get(key) ?? [];
    if (!list.some((entry) => entry.slug === ref.slug)) list.push(ref);
    result.set(key, list);
  };
  for (const event of events) {
    collectEvent(event, calendar, window, add);
  }
  return result;
}
