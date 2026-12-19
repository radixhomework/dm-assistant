## Why

P5's second deliverable (ROADMAP.md): the AI harness has no way to reach the world's records. Today `/mcp` is a transport stub with an empty tool list and no authentication. The product's promise to the DM — "the harness produces proposals, accepted in a few gestures" (PRODUCT.md §4) — starts with a scoped read access and a write path that can only ever produce proposals and annotations (GOVERNANCE.md rule 7).

## What Changes

- **MCP authentication**: opaque Bearer tokens, per-DM, hashed in the database, carrying a single scope level — `read`, `annotate` or `propose` (cumulative). `/mcp` refuses a missing, unknown or revoked token, and the token of a blocked account.
- **Rate limiting on `/mcp`**. This wires the throttler module, which is a dependency today but is never registered: the existing `@Throttle` decorators on login, first-startup and upload set metadata nothing consumes. Wiring it activates those limits too (already required by the accounts-and-admin spec and ARCHITECTURE.md §8 — a defect fixed in passing, not a new behavior).
- **The five read tools**: `search_records(query, type)`, `get_record(slug)`, `list_type(type)`, `list_tags()`, `list_missing()` — over the same application services the REST API uses.
- **The two indirect-write tools**: `annotate(slug, message)` and `propose_modification(slug, content, justification)` create an annotation or a proposal row; they never modify a record.
- **Proposals and annotations persisted**: the two tables sketched in ARCHITECTURE.md §5, and one application service per write that is the only creation path — it checks the token scope itself, so any future adapter inherits the guardrail (double lock).
- **Token self-management**: every authenticated account creates, lists and revokes its own tokens from the account page; the secret is shown once at creation.
- **No direct-write tool, ever**: no tool creates, updates or deletes a record, a tag, an asset or a setting. The tool list is exactly the seven tools above.
- **Out of scope** (next P5 change): the review UI where the DM accepts or rejects a proposal and resolves an annotation. Proposals and annotations accumulate until then.

## Capabilities

### New Capabilities
- `mcp-server`: the `/mcp` endpoint — Streamable HTTP stateless transport, Bearer-token authentication, rate limiting, the seven tools and their results, the absence of any direct-write tool.
- `proposals-and-annotations`: what an annotation and a proposal are, how they are created, the application-service creation path and the scope check it enforces.
- `mcp-tokens`: token lifecycle (create, show once, list, revoke) and its management section on the account page.

### Modified Capabilities
- `record-tags`: the tag inventory requirement states that the MCP `list_tags()` tool is out of scope until the MCP phase — the phase has arrived; the requirement now says the tool reads the same inventory.

## Impact

- `app/src/mcp` — the controller gains token authentication, tool registration, scope checks and the throttler decorator; the module gains the proposals service.
- `app/src/proposals`, `app/src/annotations` — empty skeletons become application services (creation path, scope check).
- `app/src/database/schema.ts` + a new migration — `mcp_tokens`, `proposals`, `annotations` tables.
- `app/src/auth` or `app/src/mcp` — token verification (hash lookup, account status); a `McpTokensService` for the lifecycle; `ThrottlerModule` registered in `app.module`.
- `app/src/app.module.ts` — throttler module and guard registration (global, applied only where `@Throttle` is set).
- `app/src/entities/tags.controller.ts` — the tag inventory query moves from the controller into a service so both adapters share it (no behavior change on `GET /api/tags`).
- `packages/schemas` — Zod schemas for token creation, tool inputs and proposal content.
- `app-web` — account page: a token section (list, create, one-time secret display, revoke); i18n fr + en through the impeccable skills.
- `ARCHITECTURE.md` — §7 records the scope ladder and the rate limit; §8 notes that the throttler is active.
- `docs/mcp.md` — operator and harness setup documentation (proxy requirement: buffering disabled on `/mcp`).
- No change to the record write path: `EntitiesService.update` is not called from the MCP adapter.
