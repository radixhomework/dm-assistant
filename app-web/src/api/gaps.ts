import { api } from "./client.js";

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

/** The pending `[TO BE SPECIFIED]` inventory, grouped by record. */
export async function fetchGaps(params: { type?: string } = {}): Promise<GapInventory> {
  const search = new URLSearchParams();
  if (params.type) search.set("type", params.type);
  const query = search.toString();
  return api<GapInventory>(`/api/gaps${query.length > 0 ? `?${query}` : ""}`);
}
