## 1. Data layer

- [x] 1.1 Add `lifetimeDays` and `expiresAt` to `mcpTokens` in `schema.ts`; write migration `0016_token_lifecycle.sql` (add nullable columns, backfill 90 days from creation, set NOT NULL) and append it to the journal. Verify: `npm run db:migrate -w app` succeeds on the test database.
- [x] 1.2 Extend the migration contract spec: the two columns, their NOT NULL, and the backfill of an existing row. Verify: `mcp.spec.ts` green.

## 2. Schemas

- [x] 2.1 In `packages/schemas`: `createMcpTokenSchema` gains `lifetimeDays` (integer 1–365); `MCP_TOKEN_DEFAULT_LIFETIME_DAYS = 90`. Verify: unit tests cover the bounds and the default constant.

## 3. Tokens — backend

- [x] 3.1 `McpTokensService`: `create` stores the lifetime and the expiry; `list` returns `expiresAt` and a derived `state` (`active` / `expired` / `revoked`); `authenticate` refuses an expired token; `revoke` stays; `rotate` issues a new secret, restarts the expiry, clears an expiry, refuses a revoked token; `delete` removes the row. Verify: DB-backed spec covers each scenario of the mcp-tokens delta (expiry refused, rotation invalidates the old secret and revives an expired token, revoked not rotatable, delete keeps the proposals).
- [x] 3.2 `McpTokensController`: `POST :id/revoke`, `POST :id/rotate` (rate-limited like creation), `DELETE :id` deletes; a token of another account is `404` for all three. Verify: controller spec green; `mcp.integration.spec.ts` updated to the new verbs and green.
- [x] 3.3 End to end: an expired token refused by `/mcp`, the old secret refused after a rotation, the new one accepted. Verify: integration spec covers it.

## 4. Frontend — token section and account page

- [x] 4.1 `McpTokensSection`: lifetime field on the creation form (default 90), expiry date and state per token, rotate action (hidden on revoked tokens), delete action, rotate confirmation; the one-time secret panel reused for rotation. Verify: component tests cover creation with lifetime, the three states, rotate showing a new secret and moving the expiry, delete removing the row, a refused rotation.
- [x] 4.2 `AccountPage`: two-column first row (Profile | Password), then the token section, then Attribution; stacked below `lg`. Verify: component test asserts the order and the column grouping.
- [x] 4.3 i18n: every new label in `fr.json` and `en.json` committed together. Verify: catalogs parity test green, no hard-coded string in the section.

## 5. Documentation

- [x] 5.1 Update `docs/mcp.md` (lifetime, rotation, deletion, the endpoints) and `ARCHITECTURE.md` §5 (`mcp_tokens` columns). Verify: the documents match the migration and the controller routes.

## 6. Verification

- [x] 6.1 `npm run test`, `npm run lint`, `npm run typecheck` at the root. Verify: all green; CI green on the PR.
- [x] 6.2 Revision after review: the maximum lifetime is 365 days. Verify: the schema test refuses 366 and accepts 365; the form's field carries the bound.
