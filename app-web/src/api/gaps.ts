import { api } from "./client.js";
import { queryClient } from "../query-client.js";

/** One pending marker: the field key (rendered through the `fields.*`
 * labels) and the note after the colon, empty for a bare marker. */
export type GapEntry = { fieldKey: string; note: string };

export type GapRecordGroup = {
  id: string;
  slug: string;
  title: string;
  type: string;
  markers: GapEntry[];
};

export type GapInventory = {
  records: GapRecordGroup[];
  recordCount: number;
  markerCount: number;
};

/**
 * Marks the inventory cache stale: the client disables focus refetching,
 * so every write that can add or remove a marker (record save, record
 * deletion, catalog import and purge) calls this — the header's pending
 * count must follow the DM's edits without a page reload. Callers start
 * it and move on (`void`): the refresh runs in the background, and a
 * slow inventory request must never hold the view after a stored write.
 */
export function invalidateGapInventory() {
  return queryClient.invalidateQueries({ queryKey: ["gaps"] });
}

/** The pending `[TO BE SPECIFIED]` inventory, grouped by record. */
export async function fetchGaps(params: { type?: string } = {}): Promise<GapInventory> {
  const search = new URLSearchParams();
  if (params.type) search.set("type", params.type);
  const query = search.toString();
  return api<GapInventory>(query.length > 0 ? "/api/gaps?" + query : "/api/gaps");
}
