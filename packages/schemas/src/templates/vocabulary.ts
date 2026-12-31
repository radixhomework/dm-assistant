/**
 * Shared field-type vocabulary used by the per-template schemas
 * (PRE-SPEC.md §5): currency-aware money, world-calendar dates, recurrence,
 * free numeric strings, asset references and play order.
 */

import { z } from "zod";

/**
 * Shared field-type vocabulary (PRE-SPEC.md §5). Field keys are the
 * snake_case form of the templates' English labels, verbatim (they are
 * data, outside the i18n catalogs).
 */

export const currencies = ["gp", "sp", "cp"] as const;
export const moneySchema = z.object({
  amount: z.number(),
  currency: z.enum(currencies),
});
export type Money = z.infer<typeof moneySchema>;

/** Era is free short text ("Age of Wolves"); years are signed, no year 0. */
export const calendarDateSchema = z
  .object({
    era: z.string().min(1).max(80).optional(),
    year: z.number().int(),
    month: z.number().int().positive().optional(),
    day: z.number().int().positive().optional(),
  })
  .refine((date) => date.year !== 0, { message: "year 0 does not exist" })
  .refine((date) => date.month === undefined || date.year !== undefined, {
    message: "a month requires a year",
  })
  .refine((date) => date.day === undefined || date.month !== undefined, {
    message: "a day requires a month",
  });
export type CalendarDate = z.infer<typeof calendarDateSchema>;

/**
 * A date without a year (world-calendar spec, Events template): a month
 * with an optional day, nothing else — the date of an event that recurs
 * every year (a season, an annual festival) and therefore belongs to no
 * year of its own. The year overview reads it in every queried year.
 */
export const yearlessDateSchema = z
  .object({
    month: z.number().int().positive(),
    day: z.number().int().positive().optional(),
  })
  .strict();
/** `year?: undefined` lets a `date.year === undefined` test split the
 * EventDate union (a year-less date never carries a year). */
export type YearlessDate = z.infer<typeof yearlessDateSchema> & { year?: undefined };

/** The date of an Event's start or end: a calendar date, or one without
 * a year when the event recurs. */
export const eventDateSchema = z.union([calendarDateSchema, yearlessDateSchema]);
export type EventDate = CalendarDate | YearlessDate;

export const recurrenceSchema = z.object({
  unit: z.enum(["week", "month", "year"]),
  interval: z.number().int().positive(),
});
export type Recurrence = z.infer<typeof recurrenceSchema>;

/** Free numeric string: numbers the DM enters as text (populations, weights). */
export const numericStringSchema = z.string().min(1).max(60);

/**
 * The exact reference form (assets change, decision 1): one asset is
 * named by the application's own gateway path `/api/assets/<uuid>` —
 * lowercase hexadecimal UUID, as `crypto.randomUUID()` produces and the
 * database stores.
 */
const ASSET_PATH = /^\/api\/assets\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

/**
 * The asset id a value names, resolved like the renderer would, or
 * null: angle-bracketed Markdown destinations lose their brackets,
 * percent-encoded destinations are decoded, dot segments are
 * normalized, and an absolute URL of any origin reduces to its
 * pathname (a same-origin one requests this instance's gateway). A
 * plain value (`illustration.jpg`, `https://example.com/tower.png`)
 * names no asset.
 */
export function assetIdOfDestination(value: string): string | null {
  let candidate = value.trim();
  if (candidate.startsWith("<") && candidate.endsWith(">")) {
    candidate = candidate.slice(1, -1).trim();
  }
  try {
    candidate = decodeURIComponent(candidate);
  } catch {
    // Keep the literal value: decodeURIComponent refuses stray %.
  }
  try {
    // A parsing base only — the candidate is never fetched; https keeps
    // the analysis clean and the semantics identical (only the pathname
    // of the resolved URL is read).
    const url = new URL(candidate, "https://dm-assistant.invalid");
    return ASSET_PATH.exec(url.pathname)?.[1] ?? null;
  } catch {
    return null;
  }
}

export const assetReferenceSchema = z
  .string()
  .max(400)
  .regex(ASSET_PATH, {
    message: "an asset reference is the path /api/assets/<uuid>",
  });

export const orderSchema = z.number().int().nonnegative().max(2147483647);
