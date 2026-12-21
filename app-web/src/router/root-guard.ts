import { redirect } from "@tanstack/react-router";
import { fetchBootstrapState, type BootstrapState } from "../api/auth.js";
import type { QueryClient } from "@tanstack/react-query";
import { queryClient } from "../query-client.js";

/**
 * The root route's guard. Until the first account exists, every route
 * leads to /setup — and so does a bootstrap read that fails: an
 * application that cannot say whether it is set up cannot be entered
 * either. The guard used to fail open there, and the visitor landed in
 * an empty shell whose every page waited on an API answering 500 (a
 * fresh instance on an unmigrated database). /setup states that the
 * application is not answering and offers to try again.
 */
export async function requireBootstrappedRoot(options: {
  readonly location: { pathname: string };
  readonly client?: QueryClient;
}): Promise<void> {
  if (options.location.pathname === "/setup") return;
  const client = options.client ?? queryClient;
  // Explicit cache read + fetch keeps us off the deprecated client
  // fetchQuery/ensureQueryData overloads (S1874).
  let state: BootstrapState | null = client.getQueryData(["bootstrap"]) ?? null;
  if (!state) {
    state = await fetchBootstrapState().catch(() => null);
    // A failed read is not cached: the next navigation asks again.
    if (state) client.setQueryData(["bootstrap"], state);
  }
  if (state === null || !state.adminExists) {
    throw redirect({ to: "/setup" });
  }
}
