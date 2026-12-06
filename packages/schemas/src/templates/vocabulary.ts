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

export const recurrenceSchema = z.object({
  unit: z.enum(["week", "month", "year"]),
  interval: z.number().int().positive(),
});
export type Recurrence = z.infer<typeof recurrenceSchema>;

/** Free numeric string: numbers the DM enters as text (populations, weights). */
export const numericStringSchema = z.string().min(1).max(60);

/**
 * True when a field value resolves onto this application's asset
 * gateway — a relative path, an absolute URL of any origin whose
 * pathname targets `/api/assets/`, dot segments included
 * (`/api/./assets/x` normalizes to the gateway). Angle-bracketed and
 * percent-encoded destinations are decoded first, as the Markdown
 * parser and the browser would resolve them.
 *
 * Round 1 of the assets change: a value targeting the gateway is
 * refused in record fields until reference tracking ships (round 2) —
 * an untracked reference could outlive its asset and dangle. Round 2
 * replaces this guard with the tracked reference form.
 */
export function targetsAssetGateway(value: string): boolean {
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
    return url.pathname === "/api/assets" || url.pathname.startsWith("/api/assets/");
  } catch {
    return false;
  }
}

export const assetReferenceSchema = z
  .string()
  .max(400)
  .refine((value) => !targetsAssetGateway(value), {
    message: "asset references are not enabled yet",
  });

export const orderSchema = z.number().int().nonnegative().max(2147483647);
