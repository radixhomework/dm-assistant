import { Inject, Injectable } from "@nestjs/common";
import { asc, eq } from "drizzle-orm";
import { entities } from "../database/schema.js";
import type { Db } from "../database/database.module.js";
import { DB } from "../database/database.module.js";
import { detectGapMarkers, type GapMarker } from "./gap-markers.js";

/** One pending marker as the API carries it: the field key (rendered
 * through the `fields.*` i18n labels client-side) and the note after
 * the colon, empty for a bare marker. */
export type GapEntry = GapMarker;

/** The markers of one record, the group the inventory is shaped around. */
export type GapRecordGroup = {
  id: string;
  slug: string;
  title: string;
  type: string;
  markers: GapEntry[];
};

export type GapInventory = {
  /** Records carrying at least one marker, ordered by title. */
  records: GapRecordGroup[];
  /** Distinct records affected — group count, not marker count. */
  recordCount: number;
  /** Total pending markers across the scope. */
  markerCount: number;
};

/**
 * Gap inventory (gap-inventory capability): a query-time scan of the
 * stored records reusing the search-side field selection — always
 * fresh, correct at single-world scale, and the P5 audit restructure
 * can move to a maintained structure if it ever grows (design
 * decision 12). Report-only: resolution is the DM's edit (charter
 * rule 2) — nothing here writes.
 */
@Injectable()
export class AuditService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async inventory(filters: { type?: string }): Promise<GapInventory> {
    const rows = await this.db
      .select({
        id: entities.id,
        slug: entities.slug,
        title: entities.title,
        type: entities.type,
        fields: entities.fields,
      })
      .from(entities)
      .where(filters.type ? eq(entities.type, filters.type) : undefined)
      .orderBy(asc(entities.title));

    const records: GapRecordGroup[] = [];
    let markerCount = 0;
    for (const row of rows) {
      const markers = detectGapMarkers(row.fields);
      if (markers.length === 0) continue;
      records.push({
        id: row.id,
        slug: row.slug,
        title: row.title,
        type: row.type,
        markers,
      });
      markerCount += markers.length;
    }
    return { records, recordCount: records.length, markerCount };
  }
}
