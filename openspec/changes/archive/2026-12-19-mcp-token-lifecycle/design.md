## Context

The token surface landed with mcp-server (PR #17): `mcp_tokens(id, account_id, name, token_hash, scope, created_at, revoked_at)`, `McpTokensService` (create / list / revoke / authenticate), endpoints under `/api/account/mcp-tokens` where `DELETE :id` means "revoke", and `McpTokensSection` on `AccountPage`. Proposals and annotations reference their token with `ON DELETE SET NULL`, so deleting a token row already keeps their history.

See proposal.md for motivation and scope.

## Goals / Non-Goals

**Goals**
- A lifetime on every token, enforced at authentication.
- Rotation as the way to prolong a token: a new secret, the old one dead at once.
- A real deletion, next to a revocation that only switches the token off.

**Non-Goals**
- Reminders before expiry, per-scope or per-instance lifetime presets.
- A `last used` timestamp.

## Decisions

1. **Two columns: `lifetime_days` and `expires_at`, both NOT NULL.** The lifetime is kept on the row because rotation needs it — "restart the lifetime" has no meaning if only the date was stored. Migration `0016` backfills existing rows with the default lifetime (90 days) counted from their creation; no token becomes expired on the day the migration runs unless it is already older than that.
2. **The default lifetime is 90 days, a form default, not a schema default.** The creation request always carries the lifetime (1–365 days); the form proposes 90. The database column has no default so a forgotten value fails loudly.
3. **State is derived, not stored**: `revoked` when `revoked_at` is set, else `expired` when `expires_at` has passed, else `active`. `authenticate` adds one predicate — the expiry is later than now — to the query it already runs; nothing is cached, so expiry takes effect on the first request after the deadline.
4. **Rotation = a new secret on the same row.** `rotate(accountId, id)` generates a secret like creation, overwrites `token_hash` and `expires_at` (now + `lifetime_days`), and clears `revoked_at` when the token was only expired — an expired token is rotatable, a revoked one is not (`ConflictException`). The old secret dies with the hash: one row, one live secret. Name and scope are untouched — a scope change is a new token, because it is a different grant. *Alternative: an insert of a successor row — rejected (two rows for one credential, a history nobody reads).*
5. **Deletion really deletes.** `DELETE /api/account/mcp-tokens/:id` removes the row; `ON DELETE SET NULL` on proposals and annotations keeps their history. Revocation moves to `POST /api/account/mcp-tokens/:id/revoke` — two distinct verbs for two distinct meanings, and the idempotent "revoke" no longer hides behind a DELETE that kept its row.
6. **Rotation is rate-limited like creation** (10/min): both mint a secret.
7. **Account page composition.** A two-column grid on the first row (`Profile` | `Password`), then the token section, then Attribution; `grid-cols-1 lg:grid-cols-2`. The forms keep their `max-w-md` inside wider columns. The token section and Attribution span the full width of the content block, like the other sections of the page: the creation fields share one row from `lg` (stacked below), and the token rows and the revealed secret are not capped. On the token rows, each action keeps its confirmation (`confirm`), as the page's other destructive actions do; rotation's confirmation says the previous secret stops working.

## Risks / Trade-offs

- [A DM rotates a token and loses the new secret] → Same as creation: the recovery is another rotation, which is one click and restarts the lifetime again.
- [The 90-day default is a guess] → It is a form default the DM changes per token; the lifetime of existing tokens can be reset by a rotation.
- [`DELETE` changes meaning between PR #17 and this change] → Nothing deployed depends on it: the only client is the account page, updated in the same change; the integration spec pins the new verbs.

## Migration Plan

Migration `0016_token_lifecycle.sql`: two `ALTER TABLE … ADD COLUMN`, a backfill, then `SET NOT NULL`. Additive. Rollback: drop the two columns; tokens keep working (the code of PR #17 ignores the expiry).

## Open Questions

None blocking.
