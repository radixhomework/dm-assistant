## Context

`UsersService.setStatus(id, status)` updates any account; `deleteUser(id, actingUserId)` already refuses the acting administrator's own account (`ConflictException("You cannot delete your own account")`) and `UsersTab` maps that message to a translated label. `PATCH /api/admin/users/:id/status` carries the target id in the path and the acting user in the session.

`docker-compose.yml` passes `PORT`, `DATABASE_URL`, the five `S3_*` variables and `TRUST_PROXY_HOPS` to the application container; `SESSION_SECRET` and `COOKIE_SECURE` are not in its `environment`, so `envSchema` supplies its development defaults (`dev-only-session-secret`, `false`). The local override (`docker-compose-local.yml`) adds defaults for the variables the deployment file leaves without one.

See proposal.md for motivation and scope.

## Goals / Non-Goals

**Goals**
- No lock-out of the last administrator by a click in the panel.
- A deployment cannot silently run on the repository's development secret.

**Non-Goals**
- Secret rotation on a live instance; the session-regeneration point raised with the mcp-server change (reviewed with the DM: not treated).

## Decisions

1. **The refusal lives in the service, like the deletion's.** `setStatus` takes the acting user and throws `ConflictException("You cannot block your own account")` when `status === "blocked"` and `id === actingUserId`. The controller passes `req.user!.id`, as `delete` does. Unblocking oneself stays possible — harmless, and it keeps the method symmetric for a direct call. *Alternative: hide the button only — rejected (the API would stay open).*
2. **The panel shows the refusal and removes the temptation.** `UsersTab` maps the message to a new `admin.selfBlock` label (the `admin.selfDelete` pattern) and renders no block action on the administrator's own row (the session's `id`, already in the `["me"]` cache). Both: the message for a direct call, the hidden action for the click.
3. **The requirement lives in the application's startup, not in Compose's interpolation.** The deployment file passes both values as they come — `SESSION_SECRET: ${SESSION_SECRET}` — and sets no default: unset, Compose hands the container an empty string, and `envSchema` refuses an empty `SESSION_SECRET` (minimum 16 characters) or `COOKIE_SECURE` (an enum of `true` / `false`), so startup fails naming the variable. The file's contract — "none has a default here" — is kept, and the one value a deployment must choose cannot slip through. *Corrected during implementation (2026-12-18): the first draft used Compose's required syntax, `${SESSION_SECRET:?message}`. Compose interpolates the deployment file before it merges the local override, so that syntax refused the local stack too, whatever the override defaulted. The application-level refusal covers what the Compose-level one could not: a deployment started any other way, and the empty value, fail the same way.*
4. **The local override carries the development defaults** (`dev-only-session-secret`, `false`), like the `S3_*` variables: a local stack starts from a copied `.env.example`, where both variables are documented with their development values and a note to change them for a deployment.

## Risks / Trade-offs

- [An operator who already deploys without `SESSION_SECRET` fails at the next `up`] → That is the point: the error names the variable and the fix is one line in `.env`. The instance has no deployed installation yet beyond the DM's local stack.
- [The development default remains reachable outside Compose] → `npm run dev` needs it; the compose is the deployment path (ARCHITECTURE §9) and it is now closed.

## Migration Plan

No data change. A deployment adds the two variables to `.env` before its next `up`; the local stack is unaffected. Rollback: revert the two compose files.

## Open Questions

None blocking.
