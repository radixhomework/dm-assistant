Implementation on one branch, `feat/production-deployment`, opened as a PR: **R1** = groups 1–2, **R2** = groups 3–6, merged at its end.

## 1. Security headers

- [ ] 1.1 Add `helmet` to `app` dependencies; `app/src/api/security-headers.ts` exports the middleware configured with the directives of design.md decision 2 and the HSTS of decision 3; `main.ts` registers it right after `NestFactory.create`, before the body parsers and the shell. Verify: `npm run build -w app` and `npm run typecheck -w app` pass.
- [ ] 1.2 `app/src/shell.spec.ts`: the page, a static file, a route that does not exist and a non-GET refusal carry every header; the script directive of the policy names only `'self'`, without `unsafe-inline` or `unsafe-eval`. Verify: the spec passes.
- [ ] 1.3 `app/src/api/health.controller.spec.ts` and the MCP and asset controller specs: an API answer, an MCP answer, an asset download (exact content type kept) and an unauthenticated refusal carry every header. Verify: the specs pass; a shared `expectSecurityHeaders(res)` helper serves them all.
- [ ] 1.4 A spec reads the middleware's configuration and pins the hosts: the policy names no host but `'self'`, `fonts.googleapis.com` and `fonts.gstatic.com` — the latter two in `connect-src` too, since the service worker fetches a font file itself on a cache miss (`app-web/src/pwa/theme-fonts.ts`, the worker's cache-first route); HSTS is one year without `includeSubDomains` or `preload`. Verify: the spec fails if a host or a directive is added without editing it.

## 2. By hand under the policy (R1's exit)

- [ ] 2.1 On the local stack with the browser console's violations visible: sign in, the home page, a record in reading and in edit (TipTap: mentions, a table, an image, a date), the calendar, search, an asset upload and the viewer, the review page with a prose change shown, the admin panel. Verify: zero Content Security Policy violation, in the console and in a `Content-Security-Policy-Report-Only` run if one is needed to look; recorded in the PR. Any directive change goes through design.md decision 2.

## 3. Compose (R2)

- [ ] 3.1 `app/src/api/health.controller.ts`: the health route is marked `@Public()` — today it answers `401` to a request without a session (found on 2026-12-26, on the local stack), so a container healthcheck polling it would never report healthy. Verify: `health.controller.spec.ts` asserts an anonymous request gets a success status; a module-level spec pins that `/api/health` is the only route made public besides the ones that already are.
- [ ] 3.2 `docker-compose.yml`: `restart: unless-stopped` on `app` and `postgres`; a `healthcheck` on `app` polling `http://127.0.0.1:3000/api/health` with Node's `fetch`, failing on a non-2xx answer, with a start period covering a migration. Verify: `compose.spec.ts` resolves the stack and asserts both; `docker compose ps` reports `healthy` on the local stack.
- [ ] 3.3 By hand: the application process killed **from the host's PID namespace** — a signal sent from inside the container cannot reach its own PID 1 — with `docker kill --signal=KILL <container>`; should Docker record that as an operator's stop, then by the container's host PID (`kill -9 $(docker inspect -f '{{.State.Pid}}' <container>)`), which it cannot; either way a `docker compose stop` is the operator's stop the policy must respect → the container comes back with its restart count increased; `docker compose stop` → nothing restarts; `docker compose down --volumes` then `up -d` on an empty database → healthy and the wizard reachable. Verify: observed, recorded in the PR.

## 4. The deploy command

- [ ] 4.1 `deploy/deploy.sh`: `set -euo pipefail`; a usage line; the required-variables check (`SESSION_SECRET`, `COOKIE_SECURE`, `PG_*`, `S3_*`) that stops before building and names the missing variable; `docker compose build app`; `docker compose up -d`; the poll of `GET /api/bootstrap` on `APP_PORT` (120 s, overridable); on failure `docker compose logs --tail 100 app` and exit 1. Verify: `shellcheck deploy/deploy.sh` is clean (shellcheck installed in CI for the step).
- [ ] 4.2 Spec `app/src/deployment/deploy.spec.ts` (container mode): (a) a configured environment → exit 0 after the application answers; (b) an environment without `SESSION_SECRET` → non-zero, the variable named, no image built; (c) a checkout whose migration fails (a scratch copy with an unparsable migration) → non-zero and the migration named in the printed logs. Verify: the three cases pass; skip explicitly without the Docker CLI.
- [ ] 4.3 By hand on the local stack: `deploy/deploy.sh` from a copy of `.env.example` with a deployment-shaped `.env` (a throwaway S3, `COOKIE_SECURE=true`, `TRUST_PROXY_HOPS=1`). Verify: exit 0 and the printed "Application is answering"; recorded in the PR.

## 5. The Apache reference configuration

- [ ] 5.1 `deploy/apache/dm-assistant.conf` per design.md decision 6: the `*:443` virtual host (placeholders for the certificate and key paths), `ProxyPreserveHost On`, the forwarded scheme, `ProxyPass` to the application port on the loopback, a `/mcp` location with `flushpackets=on`, timeouts and body limit for large uploads, no response buffering on `/mcp`; the `*:80` virtual host redirecting to HTTPS. The headers are not repeated: the application sends them. Verify: `apache2ctl -t -f deploy/apache/dm-assistant.conf` succeeds where Apache is installed.
- [ ] 5.2 `.github/workflows/ci.yml`: a step installs `apache2` and `shellcheck`, then runs `apache2ctl -t` on the reference file and `shellcheck` on the deploy script. Verify: CI green on the PR; a deliberate syntax error fails the step.
- [ ] 5.3 By hand, Apache on the developer machine fronting the local stack with a self-signed certificate (the loopback binding of `APP_PORT` per `docs/mcp.md`): sign in over HTTPS, upload a file of the instance's maximum size, read a proposal's full change, and run an MCP harness tool call on `/mcp` with a streamed answer. Verify: all four work; the response headers seen by the browser are the application's; recorded in the PR.

## 6. Documentation

- [ ] 6.1 `docs/deployment.md`: the instance checkout, `.env`, the proxy (the reference Apache configuration and the generic requirements), `deploy/deploy.sh`, reading a failure, rolling back, updating, and the monthly backup drill's pointer to `docs/backup-restore.md`. Verify: every command in the document is one a task ran.
- [ ] 6.2 `README.md`: the "Reverse proxy" excerpt and the deployment paragraphs move to `docs/deployment.md`, which README points at. `docs/mcp.md`'s "For the operator": the proxy bullets point at `docs/deployment.md` and the Apache file. Verify: no two documents describe the proxy differently.
- [ ] 6.3 `ARCHITECTURE.md`: §1's proxy line (TLS and forwarding — the headers come from the application), §8 (the headers are the application's; HSTS included), §9 (the deploy command, `restart: unless-stopped`, the healthcheck, the reference configuration). `.env.example`: the two comments that still say "P6" name the real thing. Verify: each sentence matches a file in the repository.

## 7. Verification

- [ ] 7.1 `npm run build && npm run lint && npm run typecheck && npm run test` at the root. Verify: green locally and CI green on the PR, CodeQL included.
