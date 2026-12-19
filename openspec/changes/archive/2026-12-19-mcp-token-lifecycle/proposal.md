## Why

The first token surface (mcp-server) gives a token an endless life and a single way out — revocation, which keeps the row. The DM asked for the three controls a credential needs in practice: a lifetime decided at creation, a key rotation that issues a fresh secret and restarts the lifetime, and a real deletion. The same feedback asks for the account page in two columns, where these new controls live.

## What Changes

- **Token lifetime**: a token is created with a lifetime in days and carries an expiry date. An expired token is refused by `/mcp` exactly like a revoked one.
- **Key rotation**: one action replaces the secret of an existing token — the previous secret stops working immediately, the new one is shown once, and the expiry restarts from the rotation day with the token's lifetime. Rotation also revives an expired token; a revoked token is not rotatable (recreate it).
- **Token deletion**: an account can delete any of its tokens, active, expired or revoked. The row goes; the proposals and annotations created through it are kept, without their token reference. Revocation stays as the "switch off without deleting" action.
- **Account page in two columns**: Profile and Password side by side on the first row, the MCP tokens below, Attribution below that; stacked on narrow screens.
- **Out of scope**: configurable lifetime presets, a notification before expiry, tokens owned by someone else than their creator.

## Capabilities

### New Capabilities

None.

### Modified Capabilities
- `mcp-tokens`: the token lifecycle gains the lifetime, the rotation and the deletion; the token section of the account page exposes the three new controls and the expiry date.
- `mcp-server`: `/mcp` refuses an expired token.
- `accounts-and-admin`: the account page's composition in two columns.

## Impact

- `app/src/database/schema.ts` + migration `0016` — `mcp_tokens.lifetime_days`, `mcp_tokens.expires_at` (backfilled for existing rows).
- `app/src/mcp/mcp-tokens.service.ts`, `mcp-tokens.controller.ts` — expiry in `authenticate`, `rotate`, `delete`, the revoke endpoint moves from `DELETE` to `POST …/revoke`.
- `packages/schemas` — creation input gains the lifetime; rotation input.
- `app-web` — `McpTokensSection` (lifetime field, expiry and state per token, rotate, delete), `AccountPage` two-column composition; i18n fr + en.
- `docs/mcp.md` — the token lifecycle and the endpoints.
- Tests pinning the previous endpoint shape (`mcp.integration.spec.ts`, `mcp-tokens.controller.spec.ts`, the section tests) are updated.
