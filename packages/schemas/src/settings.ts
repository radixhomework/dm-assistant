import { z } from "zod";

/** Closed unit lists (PRE-SPEC.md §2): the admin panel edits these via selects. */
export const distanceUnits = ["m", "ft"] as const;
export const weightUnits = ["kg", "lb"] as const;
export const volumeUnits = ["L", "gal"] as const;

/**
 * Maximum upload size for assets (assets capability, DM decision of
 * 2026-12-05): an instance setting in MB rather than an operator
 * variable, so the DM changes it from the admin panel. The bounds keep
 * a simple-PUT upload reasonable (multipart is parked).
 */
export const maxUploadMbSchema = z.number().int().min(1).max(4096);
export const DEFAULT_MAX_UPLOAD_MB = 50;
export type MaxUploadMb = z.infer<typeof maxUploadMbSchema>;

export const updateSettingsSchema = z
  .object({
    worldName: z.string().min(1).max(80),
    distanceUnit: z.enum(distanceUnits),
    weightUnit: z.enum(weightUnits),
    volumeUnit: z.enum(volumeUnits),
    maxUploadMb: maxUploadMbSchema,
  })
  .partial();

export type UpdateSettingsInput = z.infer<typeof updateSettingsSchema>;

/**
 * World calendar definition (records-editor decision 7), stored as the
 * `settings.calendar` JSONB: custom months with their lengths, the week
 * length and weekday names, and a moon cycle. The date picker, the year
 * overview and the date node all derive from it.
 */
export const calendarSettingsSchema = z
  .object({
    months: z
      .array(
        z.object({
          name: z.string().min(1).max(40),
          days: z.number().int().min(1).max(400),
        }),
      )
      .min(1)
      .max(36),
    week: z.object({ days: z.number().int().min(1).max(30) }),
    dayNames: z.array(z.string().min(1).max(40)).min(1).max(30),
    moon: z.object({
      name: z.string().min(1).max(80),
      cycleDays: z.number().int().min(1).max(1000),
    }),
    /** The year the world is currently living in — the year overview's
     * default view. */
    currentYear: z.number().int(),
  })
  .refine((calendar) => calendar.dayNames.length === calendar.week.days, {
    message: "day names must fill the week",
  });
export type CalendarSettings = z.infer<typeof calendarSettingsSchema>;
