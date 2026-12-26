import { describe, expect, it } from "vitest";
import { APPLICATION_ROUTE } from "./application-route.js";

/**
 * The worker matches this expression against the path and the query
 * string (Workbox's NavigationRoute). A match gets the cached page;
 * everything else — the API and the MCP mount — goes to the network.
 */
describe("APPLICATION_ROUTE", () => {
  it("gives the single page to the application's routes", () => {
    for (const path of ["/", "/index.html", "/lore", "/lore/a-record?edit=1", "/setup"]) {
      expect(APPLICATION_ROUTE.test(path), path).toBe(true);
    }
  });

  it("leaves the API and the MCP mount to the network, query string included", () => {
    for (const path of [
      "/api",
      "/api/bootstrap",
      "/api?x=1",
      "/api/assets/an-id?download=1",
      "/mcp",
      "/mcp/",
      "/mcp?x=1",
    ]) {
      expect(APPLICATION_ROUTE.test(path), path).toBe(false);
    }
  });

  it("does not mistake a route that merely starts like the API for it", () => {
    expect(APPLICATION_ROUTE.test("/apiary-notes")).toBe(true);
    expect(APPLICATION_ROUTE.test("/mcp-server-notes")).toBe(true);
  });
});
