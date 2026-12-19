## Why

Two weaknesses met while verifying the mcp-server change. First, an administrator can block their own account: the session guard then refuses that administrator too, and an instance with a single administrator is left without anyone able to create accounts or edit the settings — the only way back is the database. Second, the deployment compose does not pass `SESSION_SECRET` or `COOKIE_SECURE` to the application container, so a deployment signs its session cookies with the development secret written in the repository and sends them without the `Secure` flag.

## What Changes

- **Self-blocking refused**: blocking refuses the administrator's own account with an explicit error, as the deletion already does; unblocking keeps working.
- **The admin panel says why**: the refusal is shown in the DM's language, and the administrator's own row offers no block action.
- **Session secrets in the compose**: the deployment compose passes `SESSION_SECRET` and `COOKIE_SECURE` with no default; when the environment does not set them, the application refuses to start, naming the variable. The local override keeps a development default for both so a local stack starts from a copied `.env.example`. `.env.example` documents them.
- **Out of scope**: rotating a secret on a running instance, the session regeneration at login (reviewed with the DM: not treated), TLS and HSTS (reverse proxy, P6).

## Capabilities

### New Capabilities

None.

### Modified Capabilities
- `accounts-and-admin`: account blocking refuses the administrator's own account; the admin panel shows no block action on it.
- `project-skeleton`: the deployment compose requires the session secret and passes the cookie flag.

## Impact

- `app/src/users/users.service.ts` — `setStatus` refuses a self-block.
- `app-web/src/components/admin/users-tab.tsx` — the own row without a block action, the refusal translated.
- `docker-compose.yml`, `docker-compose-local.yml`, `.env.example` — the two variables.
- `docs/` — the operator setup mentions the secret.
