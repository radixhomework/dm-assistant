import { api } from "./client.js";
import type { QueryClient } from "@tanstack/react-query";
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
 * Refreshes the inventory cache: the client disables focus refetching,
 * so every write that can add or remove a marker (record save, record
 * deletion, catalog import and purge) calls this — the header's pending
 * count must follow the DM's edits without a page reload. A request
 * still in flight is cancelled first: it may have read the inventory
 * before the write landed, and invalidating alone would reuse its
 * result. `client` is the query client the calling view renders with
 * (the shared one unless a test provides its own).
 */
export function refreshGapInventory(client: QueryClient = queryClient): void {
  void client
    .cancelQueries({ queryKey: ["gaps"] })
    .then(() => client.invalidateQueries({ queryKey: ["gaps"] }));
}

/**
 * The unfiltered inventory query, shared by every view that shows the
 * pending count (the shell header and the Lore page). The count is
 * read as current until a write invalidates it: mounting a view never
 * refetches it on its own, so the header's count does not blink with
 * navigation. After a failed read, a mounting view tries again.
 */
export const gapInventoryOptions = {
  queryKey: ["gaps"],
  queryFn: () => fetchGaps(),
  staleTime: Infinity,
  retry: false,
  refetchOnMount: (query: { state: { status: string } }) =>
    query.state.status === "error" ? ("always" as const) : false,
};

/** The pending `[TO BE SPECIFIED]` inventory, grouped by record. */
export async function fetchGaps(params: { type?: string } = {}): Promise<GapInventory> {
  const search = new URLSearchParams();
  if (params.type) search.set("type", params.type);
  const query = search.toString();
  return api<GapInventory>(query.length > 0 ? "/api/gaps?" + query : "/api/gaps");
}
