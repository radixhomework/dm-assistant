## Context

`/mcp` is a P0 stub: `McpController` (`app/src/mcp/mcp.controller.ts`) creates a `McpServer` plus a stateless `StreamableHTTPServerTransport` (`enableJsonResponse: true`) per request, with an empty tool list, and is exempt from nothing — the global `AuthGuard` lets it through only because it never reads the session. `@modelcontextprotocol/sdk` ^1.32 is already a dependency. `ProposalsModule` and `AnnotationsModule` are empty skeletons already imported by `AppModule`. No `mcp_tokens`, `proposals` or `annotations` table exists (`schema.ts`, migrations 0000–0014).

The access model is the P1 rule (PRE-SPEC §3): one world, every authenticated `dm` or `admin` account has full access; no share grants exist. ARCHITECTURE §7's "scoped to the DM's accessible worlds and campaigns" therefore resolves, today, to "everything the owner account sees".

`@nestjs/throttler` ^6.7 is a dependency and `@Throttle` is set on login (10/min), first-startup (3/min) and upload, but `ThrottlerModule` and `ThrottlerGuard` are registered nowhere — those limits are inert.

The tag inventory query lives inside `TagsController.inventory()` (raw SQL); the MCP adapter must not import a controller, so it moves to a service. The REST endpoints reuse `SearchService.search`, `EntitiesService.getBySlug` / `list`, `AuditService.inventory`; record edits go through `EntitiesService.update` (template validation through `templateSchemaOf(type).fields.safeParse`, source-readonly refusal `source_readonly`).

See proposal.md for motivation and scope.

## Goals / Non-Goals

**Goals**
- Seven tools over the existing application services, behind a Bearer token whose scope is enforced twice.
- A creation path for proposals and annotations that future adapters (and the review UI) reuse unchanged.
- The tables the review UI will need, with the attribution columns already filled.

**Non-Goals**
- Accepting, rejecting or resolving anything — no REST endpoint, no page for it in this change.
- Per-tool result pagination: the tools return the services' current shapes and bounds (search is capped at 50 by `SearchService`; `list_type` returns summaries only). Revisit if a catalog import makes `list_type` answers unwieldy.
- MCP-side sessions, OAuth, token expiry, per-token last-used tracking.
- Changing what `list_missing` detects or what a search matches — the tools expose the existing behavior as is.

## Decisions

1. **Scope is a ladder, not a set.** ARCHITECTURE §5 sketches `scopes[]`; a set invites a token with `propose` but no `read`, which cannot even read the record it proposes on. One level among `read` < `annotate` < `propose` covers the governance need (a read-only harness, a flagging harness, a proposing harness) with one selector in the UI and one comparison in code (`level(token) >= level(tool)`). *Alternative: independent flags — rejected (more states, none useful).*

2. **Token format and storage.** Secret = `dmt_` + 32 random bytes in base64url (43 chars, 256 bits). The row stores its SHA-256 hex in `token_hash`; verification hashes the presented secret and looks the hash up (unique index). A high-entropy secret needs no slow hash: argon2id here would only add latency to every MCP request. A hash lookup also means an unknown token costs one indexed SELECT. The prefix makes a leaked secret recognizable in logs and scans. *Alternative: argon2id like passwords — rejected (defends against low-entropy guessing, which does not apply).*

3. **Authentication in the MCP module, not a global guard.** `/mcp` is marked `@Public()` (the session guard has no business there) and `McpController` resolves the token through `McpTokensService.authenticate(bearer)` → `{ token, account }` or `401`. Checks on every request: hash found, `revoked_at IS NULL`, account exists and is `active`. No caching of the lookup: revocation and blocking must take effect on the next request. *Alternative: an `APP_GUARD` reading `Authorization` — rejected (couples the session guard to the MCP adapter; the REST API must keep ignoring Bearer headers).*

4. **One `McpServer` built per request, tools closed over the caller.** The stub's per-request server stays: tool handlers receive the authenticated `{ token, account }` in a closure, so no request-scoped DI or `AsyncLocalStorage` is needed. Tools are registered from one declarative list `{ name, scope, schema, run }` — the list is the single place that defines what exists, and a test asserts it is exactly the seven names. `req.body` parsing: the JSON body parser already covers `/mcp` (it is excluded only for `PUT /api/assets*`). Server version comes from the app package version instead of `0.0.0`.

5. **The double lock, concretely.** First lock — the adapter: a tool whose level exceeds the token's is not callable; the check is in the tool registration itself, so adding a tool without declaring a scope fails at startup. Second lock — the service: `ProposalsService.create(input, actor)` and `AnnotationsService.create(input, actor)` take `{ tokenId, accountId, scope }` and each re-checks `scope` before writing; a lower scope throws `ForbiddenException`. Neither service injects `EntitiesService`'s write methods: they read the record (`getBySlug`) to validate and target it, and insert their own row. `McpModule` never imports an update path. A test asserts the MCP controller's only write calls go to these two `create` methods.

6. **Proposal content = the edit form's vocabulary, validated merged.** `content` is `{ title?, tags?, fields? }` (`updateEntitySchema`). At creation the service merges it over the record as it stands (`{ ...record.fields, ...content.fields }`, same for title/tags) and validates with the record's template schema, reusing `EntitiesService.validateFields`; it also refuses a source-readonly record through the existing `assertSourceEditable`. Refusal lists the offending field keys, so the harness can correct its proposal. Merged validation guarantees an accepted proposal is appliable *when created*; the review change re-validates at accept time (the record may have moved since). A size cap (64 kB serialized) bounds stored content. *Alternative: store anything, validate at accept — rejected (the harness would learn of its mistake sessions later).*

7. **Annotation kind is fixed.** ARCHITECTURE sketches `annotations.kind`; the tool signature has no kind parameter and the charter gives one reason for an annotation: a flagged inconsistency. Every row is `kind = 'coherence'`. If the review UI ever needs other kinds, the column is there.

8. **Tables.**
   - `mcp_tokens(id uuid pk, account_id → users ON DELETE CASCADE, name text, token_hash text unique, scope enum read|annotate|propose, created_at, revoked_at null)`
   - `proposals(id uuid pk, entity_id → entities ON DELETE CASCADE, content jsonb, justification text, status enum proposed|accepted|rejected default proposed, source_token_id → mcp_tokens ON DELETE SET NULL, created_by → users ON DELETE SET NULL, created_at)`
   - `annotations(id uuid pk, entity_id → entities ON DELETE CASCADE, kind text default 'coherence', message text, source_token_id → mcp_tokens ON DELETE SET NULL, created_by → users ON DELETE SET NULL, created_at, resolved_at null)`
   `created_by` is denormalized next to `source_token_id` so the author survives token deletion and is readable without a join. A deleting record takes its proposals and annotations with it — an annotation about nothing is noise. `entity_id → CASCADE` needs `ON DELETE CASCADE` on the record side only; no other table changes.

9. **Throttler wiring — opt-in.** `ThrottlerModule.forRoot(THROTTLER_CONFIGURATION)` (one named throttler `default`) and an `OptInThrottlerGuard` — a `ThrottlerGuard` subclass whose `shouldSkip` returns true for a route that carries no `@Throttle` metadata — as a second `APP_GUARD`, after `AuthGuard`. The limit therefore applies exactly where a decorator stands: the three existing ones plus `@All("/mcp")` (120/min per client address, constant `MCP_THROTTLE`) and token creation (10/min). The throttler's default in-memory storage fits one instance. This activates the login and first-startup limits the accounts-and-admin spec already requires — see Risks. *Corrected during implementation (2026-12-17): the first draft read `forRoot([])`, on the assumption that an empty configuration leaves undecorated routes alone. The stock guard iterates the configured throttlers only, so `@Throttle` merely tunes a throttler that must exist — with an empty configuration nothing is limited, and with a configured one every route is. The subclass is what makes the limit opt-in; it reads the library's metadata keys, which are not exported, and a spec pins that reading.* *Alternative: a global default limit on every route — rejected (the API makes no such promise: a search on each keystroke, a shared address behind a proxy).*

10. **Token endpoints under the session.** `GET/POST /api/account/mcp-tokens`, `DELETE /api/account/mcp-tokens/:id` (revoke), guarded by the global session guard and filtered by `request.user.id` — no admin guard, every account manages its own. The secret is returned by `POST` only. *Alternative: admin panel — user decision: each account manages its own.*

11. **Account page section, not a new page.** Tokens are a per-account concern like language and password; the account page gets a third section (`McpTokensSection` component) with TanStack Query, a creation dialog showing the secret once (copy control, endpoint URL, "not shown again" notice), and a revoke confirmation. No token list in the admin panel. Design and build go through the impeccable skills; labels in fr + en.

12. **Tag inventory to a service.** `TagsService.inventory()` (or a new small service in `entities/`) holds the query; `TagsController` and the `list_tags` tool both call it. `GET /api/tags` response unchanged.

## Risks / Trade-offs

- [Wiring the throttler changes runtime behavior beyond `/mcp`] → Login, first-startup and upload limits become real. Those are specified behavior (accounts-and-admin "Login SHALL be rate-limited", ARCHITECTURE §8) and the security baseline in AGENTS.md §6; leaving them inert to avoid touching them would ship the MCP endpoint as the only rate-limited door. Verification walks login and upload flows against the dev stack, and any spec that assumed unlimited calls is fixed in this change.
- [Throttler keyed by IP behind a reverse proxy] → Express must see the client IP (`trust proxy`); with the proxy in front and `trust proxy` unset, every request shares the proxy's IP and the limit becomes global. Task: set `trust proxy` from an env setting documented for operators, and state it in `docs/mcp.md`.
- [In-memory throttler resets on restart] → Acceptable: the limit defends against runaway clients, not against a determined attacker; a restart clears counters, which is harmless.
- [No token expiry] → Revocation is one click and immediate; expiry would push harnesses toward long-lived secrets anyway. Revisit if the DM asks.
- [`list_type` on a large imported catalog] → Summaries only (slug, title, type, perimeter, tags); the SRD catalogs are in the low thousands at most. Capped output is a follow-up if answers grow past what a context window tolerates.
- [Review UI deferred] → Proposals accumulate invisibly until the next change. Acceptable for one round; the tables are ready and the next change is P5's last.

## Migration Plan

One additive migration (`0015`): three new tables, no change to existing ones. Deploy adds the endpoint's behavior (the path already exists, so no proxy route to add — only the buffering requirement, already documented in ARCHITECTURE §9). Rollback drops the three tables; records are untouched by construction. `trust proxy` is a new environment variable with a safe default (off) — operators behind a proxy set it.

## Open Questions

None blocking.
