/**
 * What the offline shell answers with the single page (offline-shell
 * capability). The service worker tests this against the path AND the
 * query string, so the API and the MCP mount are excluded on `?` too:
 * `/api?x=1` must reach the network, not the cached page.
 */
export const APPLICATION_ROUTE = /^(?!\/?(api|mcp)(\/|\?|$))/;
