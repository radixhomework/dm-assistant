import { Inject, Injectable } from "@nestjs/common";
import { eq, sql } from "drizzle-orm";
import {
  backupOutcomeSchema,
  calendarSettingsSchema,
  DEFAULT_MAX_UPLOAD_MB,
  distanceUnits,
  maxUploadMbSchema,
  volumeUnits,
  weightUnits,
  type BackupOutcome,
  type CalendarSettings,
  type UpdateSettingsInput,
} from "@dm/schemas";
import type { Db } from "../database/database.module.js";
import { DB } from "../database/database.module.js";
import { settings } from "../database/schema.js";

/** The settings row of the last backup run (backups-and-restore). */
const LAST_BACKUP_KEY = "last_backup";

export type InstanceSettings = {
  worldName: string | null;
  distanceUnit: "m" | "ft";
  weightUnit: "kg" | "lb";
  volumeUnit: "L" | "gal";
  maxUploadMb: number;
};

/** Closed-list read: an invalid stored value falls back to the first entry. */
function unitSetting(
  map: Map<string, unknown>,
  key: string,
  values: readonly string[],
): string {
  const stored = map.get(key);
  return values.includes(stored as string) ? (stored as string) : values[0];
}

/** Bounded-number read: an invalid stored value falls back to the default. */
function maxUploadMbSetting(map: Map<string, unknown>): number {
  const parsed = maxUploadMbSchema.safeParse(map.get("max_upload_mb"));
  return parsed.success ? parsed.data : DEFAULT_MAX_UPLOAD_MB;
}

@Injectable()
export class SettingsService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async getAll(): Promise<InstanceSettings> {
    const rows = await this.db.select().from(settings);
    const map = new Map(rows.map((row) => [row.key, row.value]));
    return {
      worldName: (map.get("world_name") as string | undefined) ?? null,
      distanceUnit: unitSetting(map, "distance_unit", distanceUnits) as
        | "m"
        | "ft",
      weightUnit: unitSetting(map, "weight_unit", weightUnits) as "kg" | "lb",
      volumeUnit: unitSetting(map, "volume_unit", volumeUnits) as "L" | "gal",
      maxUploadMb: maxUploadMbSetting(map),
    };
  }

  /**
   * The maximum upload size in MB, read on every upload so a change
   * in the admin panel applies without a restart.
   */
  async getMaxUploadMb(): Promise<number> {
    const [row] = await this.db
      .select({ value: settings.value })
      .from(settings)
      .where(eq(settings.key, "max_upload_mb"))
      .limit(1);
    return maxUploadMbSetting(new Map(row ? [["max_upload_mb", row.value]] : []));
  }

  async update(input: UpdateSettingsInput): Promise<InstanceSettings> {
    const rows = Object.entries(input).map(([key, value]) => ({
      key: key.replace(/[A-Z]/g, (c) => "_" + c.toLowerCase()),
      value,
    }));
    if (rows.length > 0) {
      await this.db
        .insert(settings)
        .values(rows)
        .onConflictDoUpdate({
          target: settings.key,
          set: { value: sql`excluded.value`, updatedAt: new Date() },
        });
    }
    return this.getAll();
  }

  /**
   * The world calendar definition, null when never defined. A stored but
   * invalid shape reads as undefined (the admin editor redefines it).
   */
  async getCalendar(): Promise<CalendarSettings | null> {
    const [row] = await this.db
      .select()
      .from(settings)
      .where(eq(settings.key, "calendar"))
      .limit(1);
    if (row === undefined) return null;
    const parsed = calendarSettingsSchema.safeParse(row.value);
    return parsed.success ? parsed.data : null;
  }

  async updateCalendar(input: CalendarSettings): Promise<CalendarSettings> {
    await this.db
      .insert(settings)
      .values({ key: "calendar", value: input })
      .onConflictDoUpdate({
        target: settings.key,
        set: { value: input, updatedAt: new Date() },
      });
    return input;
  }

  /**
   * The last backup run's outcome (backups-and-restore, design decision
   * 7): null when no run was recorded, or when the stored value is not
   * one — the admin panel then says no run happened rather than fail.
   */
  async getLastBackup(): Promise<BackupOutcome | null> {
    const [row] = await this.db
      .select({ value: settings.value })
      .from(settings)
      .where(eq(settings.key, LAST_BACKUP_KEY))
      .limit(1);
    if (row === undefined) return null;
    const parsed = backupOutcomeSchema.safeParse(row.value);
    return parsed.success ? parsed.data : null;
  }

  async recordLastBackup(outcome: BackupOutcome): Promise<void> {
    await this.db
      .insert(settings)
      .values({ key: LAST_BACKUP_KEY, value: outcome })
      .onConflictDoUpdate({
        target: settings.key,
        set: { value: outcome, updatedAt: new Date() },
      });
  }
}
