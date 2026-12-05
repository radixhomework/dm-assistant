import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { gapInventoryOptions, refreshGapInventory } from "./gaps.js";

/** A client whose `["gaps"]` query is loading, its request held in
 * flight by the test. */
function loadingClient() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const queryFn = vi.fn(() => new Promise(() => undefined));
  const observer = new QueryObserver(client, { queryKey: ["gaps"], queryFn });
  const unsubscribe = observer.subscribe(() => undefined);
  return { client, queryFn, unsubscribe };
}

describe("refreshGapInventory", () => {
  afterEach(() => vi.clearAllMocks());

  it("cancels a request in flight so the refresh reads after the write", async () => {
    // The first inventory request started before a save and has not
    // answered: invalidating alone would keep waiting on it, and its
    // result may predate the write.
    const { client, queryFn, unsubscribe } = loadingClient();
    try {
      await vi.waitFor(() => expect(queryFn).toHaveBeenCalledTimes(1));
      refreshGapInventory(client);
      await vi.waitFor(() => expect(queryFn).toHaveBeenCalledTimes(2));
    } finally {
      unsubscribe();
      client.clear();
    }
  });

  it("reads the count once across the views that mount it", async () => {
    // The header shows the count; a page mounted later (Lore) reads the
    // same cache entry without a request of its own.
    const client = new QueryClient();
    const queryFn = vi.fn(async () => ({ records: [], recordCount: 0, markerCount: 1 }));
    const options = { ...gapInventoryOptions, queryFn };
    const first = new QueryObserver(client, options);
    const stop = first.subscribe(() => undefined);
    await vi.waitFor(() => expect(first.getCurrentResult().isSuccess).toBe(true));
    const second = new QueryObserver(client, options);
    const stopSecond = second.subscribe(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(queryFn).toHaveBeenCalledTimes(1);
    stop();
    stopSecond();
    client.clear();
  });

  it("lets a mounting view try again after a failed read", async () => {
    const client = new QueryClient();
    const queryFn = vi
      .fn<() => Promise<{ records: never[]; recordCount: number; markerCount: number }>>()
      .mockRejectedValueOnce(new Error("down"))
      .mockResolvedValue({ records: [], recordCount: 0, markerCount: 1 });
    const options = { ...gapInventoryOptions, queryFn };
    const first = new QueryObserver(client, options);
    const stop = first.subscribe(() => undefined);
    await vi.waitFor(() => expect(first.getCurrentResult().isError).toBe(true));
    const second = new QueryObserver(client, options);
    const stopSecond = second.subscribe(() => undefined);
    await vi.waitFor(() => expect(second.getCurrentResult().isSuccess).toBe(true));
    expect(queryFn).toHaveBeenCalledTimes(2);
    stop();
    stopSecond();
    client.clear();
  });

  it("starts the refresh without awaiting it", () => {
    const client = new QueryClient();
    const cancel = vi.spyOn(client, "cancelQueries").mockReturnValue(new Promise(() => undefined));
    try {
      expect(refreshGapInventory(client)).toBeUndefined();
      expect(cancel).toHaveBeenCalledWith({ queryKey: ["gaps"] });
    } finally {
      cancel.mockRestore();
    }
  });
});
