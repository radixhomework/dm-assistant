import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { refreshGapInventory } from "./gaps.js";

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
