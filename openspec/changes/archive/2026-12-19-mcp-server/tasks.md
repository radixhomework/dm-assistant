## 1. Data layer

- [x] 1.1 Add `mcpTokens`, `proposals`, `annotations` to `app/src/database/schema.ts` per design decision 8; generate the migration (`npm run db:generate -w app`, rename to a descriptive name) and apply it on the dev database. Verify: `npm run db:migrate -w app` succeeds.
- [x] 1.2 Migration contract spec in `app/src/database/` pinning the three tables: columns, scope and status enums, `token_hash` uniqueness, cascade rules (token → user, proposal/annotation → entity, `set null` on token and author). Verify: the spec passes against the migrated database.

## 2. Schemas

- [x] 2.1 In `packages/schemas`: `mcpTokenScopeSchema` (`read` < `annotate` < `propose`, with a `scopeLevel` helper), `createMcpTokenSchema` (name 1–80, scope), proposal content schema (`title?`, `tags?`, `fields?`, serialized size ≤ 64 kB) and annotation message schema (1–4000 chars). Verify: unit tests cover the level ordering, an empty content, an oversized content, an out-of-range name.

## 3. Tokens — backend

- [x] 3.1 `McpTokensService`: `create(accountId, input)` generating `dmt_` + 32 random bytes base64url and storing the SHA-256 hex; `list(accountId)` returning name, scope, created/revoked times and never the hash; `revoke(accountId, id)` refusing a token of another account; `authenticate(bearer)` returning `{ token, account }` or null on unknown hash, revoked token, missing or blocked account. Verify: DB-backed spec covers each case, including that the stored row contains no recoverable secret.
- [x] 3.2 `McpTokensController` under the session guard: `GET`/`POST /api/account/mcp-tokens`, `DELETE /api/account/mcp-tokens/:id`, scoped to `request.user.id`; `POST` rate-limited (10/min) and the only response carrying the secret. Verify: controller spec covers the one-time secret, the foreign-token refusal (404), and that no endpoint returns the hash.
- [x] 3.3 User deletion removes the account's tokens (cascade) and clears `created_by` / `source_token_id` on its proposals and annotations. Verify: a DB-backed spec on user deletion asserts both effects and that the proposal row survives.

## 4. Proposals and annotations — application services

- [x] 4.1 `ProposalsService.create(input, actor)`: scope check (`propose`), record lookup, source-readonly refusal through the existing guard, merged validation of content against the template with offending field keys reported, insert in `proposed` status with `source_token_id` and `created_by`. Verify: DB-backed spec covers the five scenarios of the proposals-and-annotations delta (untouched record, partial content, undeclared field, valid content, imported record) plus the service-level scope refusal.
- [x] 4.2 `AnnotationsService.create(input, actor)`: scope check (`annotate`), record lookup, insert with `kind = 'coherence'`, `resolved_at` null, attribution columns. Verify: DB-backed spec covers the untouched record, the unknown slug and the service-level scope refusal.
- [x] 4.3 Boundary test: neither service writes to `entities` — spec asserts the record row (title, tags, fields, `updated_at`) is byte-identical before and after a creation, and `app.module` wiring exposes no write method of `EntitiesService` to `McpModule`. Verify: tests green.

## 5. Tag inventory service

- [x] 5.1 Move the inventory query from `TagsController` into a service exported by its module; `TagsController` and the MCP tool both call it. Verify: the existing tag specs stay green; a spec covers the per-record count rule on the service.

## 6. MCP server

- [x] 6.1 Throttler wiring: `ThrottlerModule.forRoot([])` and `ThrottlerGuard` as an `APP_GUARD` after `AuthGuard`, so limits apply only where `@Throttle` stands. Verify: module spec resolves the guard; an HTTP-level test shows a route without `@Throttle` is never limited.
- [x] 6.2 `trust proxy` from a new environment setting (default off), documented in `.env.example`. Verify: env schema test covers the default; a request through a simulated proxy hop is keyed by the forwarded client IP when the setting is on.
- [x] 6.3 Tool registration from one declarative list `{ name, scope, inputSchema, run }`; `McpController` marks `/mcp` `@Public()`, authenticates the Bearer token (401 on failure, before any MCP handling), builds the per-request server with the caller closed over, and applies `@Throttle(MCP_THROTTLE)` (120/min, constant documented next to the module). Verify: the existing controller spec is rewritten to cover missing/invalid/revoked/blocked → 401, valid token reaches the transport, limit exceeded → 429.
- [x] 6.4 The five read tools over `SearchService.search`, `EntitiesService.getBySlug`, `EntitiesService.list`, the tag inventory service and `AuditService.inventory`, with Zod input schemas mapped to MCP tool errors. Verify: a spec per tool asserts the MCP result equals the service result (search order, unknown slug, unknown type, inventory shapes) and that invalid input runs no query.
- [x] 6.5 The two write tools calling `AnnotationsService.create` and `ProposalsService.create`, with adapter-level scope checks; a lower scope reports a permission tool error. Verify: spec covers read → annotate refused, annotate → propose refused, propose → created with its identifier.
- [x] 6.6 Closed-list test: the registered tool names are exactly the seven; the controller's write calls go only to the two `create` methods (mocked services, call assertions). Verify: test green and fails if a tool is added to the list without a spec update.

## 7. Frontend — token section

- [x] 7.1 Design and build `McpTokensSection` on the account page through the impeccable skills (list, empty state, creation form with name + scope, one-time secret display with copy control and endpoint URL, revoke with confirmation), TanStack Query for list/create/revoke, API error codes translated client-side. Verify: component tests cover creation showing the secret once, revocation updating the list, the empty state and a rejected revoke.
- [x] 7.2 i18n: every new label in `fr.json` and `en.json` committed together. Verify: the catalogs' parity test is green and no hard-coded string remains in the section.

## 8. Documentation and decisions

- [x] 8.1 Update `ARCHITECTURE.md`: §5 tables for `proposals`, `annotations`, `mcp_tokens` (single scope column, attribution columns), §7 scope ladder and rate limit, §8 note that the throttler is active and the `trust proxy` setting. Verify: the document matches the migration and the code constants.
- [x] 8.2 Write `docs/mcp.md`: creating a token, the endpoint URL, the seven tools with their scopes, the operator requirements (buffering disabled on `/mcp`, `trust proxy` behind a reverse proxy, the rate limit constant). Verify: a harness configured from the document alone lists the seven tools.

## 9. Verification

- [x] 9.1 End to end against the dev stack: create a token per scope on the account page, connect a real MCP client, walk each tool with each scope, revoke a token and confirm the refusal, block the account and confirm the refusal. Verify: every scenario of the three new delta specs observed.
- [x] 9.2 Regression on the now-active limits: log in repeatedly, hit first-startup and upload more than their limits. Verify: each returns 429 past its limit, normal usage is unaffected, and any spec that assumed unlimited calls is updated in this change.
- [x] 9.3 `npm run test`, `npm run lint`, `npm run typecheck` at the root. Verify: all green locally and CI green on the PR.
