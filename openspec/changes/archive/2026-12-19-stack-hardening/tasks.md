## 1. Self-blocking

- [x] 1.1 `UsersService.setStatus` refuses to block the acting administrator's own account; the controller passes the session user. Verify: DB-backed spec covers self-block refused and account unchanged, another administrator blockable, self-unblock allowed.
- [x] 1.2 `UsersTab`: no block action on the administrator's own row; the refusal translated through a new `admin.selfBlock` label in `fr.json` and `en.json`. Verify: component tests cover the own row and another account's row; catalogs parity green.

## 2. Session secrets in the compose

- [x] 2.1 `docker-compose.yml` passes `SESSION_SECRET` and `COOKIE_SECURE` with no default; `docker-compose-local.yml` provides development defaults for both; the application refuses to start on an empty value. Verify: `docker compose config` hands empty values without them and the development values with the local override; `env.test.ts` pins the startup refusal.
- [x] 2.2 `.env.example`: document the two variables (development values, deployment note). Verify: a copy of the file starts the local stack.
- [x] 2.3 A compose-resolution spec in the repository pins both behaviours, so CI catches a regression. Verify: the spec runs `docker compose config` where Docker is available and is skipped explicitly elsewhere.

## 3. Verification

- [x] 3.1 `npm run test`, `npm run lint`, `npm run typecheck` at the root. Verify: all green; CI green on the PR.
