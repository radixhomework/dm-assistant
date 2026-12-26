## Why

P6 ends with a production deployment, and two things still stand between the repository and one. The application sends no security headers: `ARCHITECTURE.md` §8 defers them to the reverse proxy, which leaves every operator to write a CSP by hand and makes a forgotten proxy a silent hole. And deploying is a paragraph of prose — "pulling the repo rebuilds the image and restarts the stack" — with no command to run, no restart policy, no healthcheck (the migrate-at-startup change left both open for P6) and no way to tell whether a deploy succeeded other than reading logs.

## What Changes

- **The application sends its security headers itself.** Every response of the application process — shell, API, MCP mount, asset gateway — carries a strict Content Security Policy, `X-Content-Type-Options: nosniff`, a referrer policy, a frame refusal, a permissions policy, HTTP Strict Transport Security and a cross-origin resource policy. An operator's proxy passes them through; it no longer has to produce them.
- **An Apache reference configuration.** A tested virtual host in the repository — TLS, the redirect from HTTP, the forwarded scheme, `/mcp` unbuffered, uploads up to the instance's maximum — fulfilling every requirement of `ARCHITECTURE.md` §9. The requirements stay generic for any other proxy.
- **A deploy command.** One script, run on the instance on the checked-out repository: it builds the image, starts the stack, waits until the application answers, and fails loudly with the logs when it does not.
- **The stack restarts and reports its health.** Both services restart unless stopped; the application container carries a healthcheck. The health endpoint becomes public: it answers `401` to a request without a session today, and a container's probe carries none.
- **Documentation sync** — `ARCHITECTURE.md` §8 (headers move from the proxy to the application) and §9 (the deploy command, the restart policy, the healthcheck, the reference proxy), `README.md` (the deployment section moves to a new `docs/deployment.md`), `docs/mcp.md`'s operator pointers, `.env.example`'s comments that still say "P6".
- **Out of scope**: a registry, a CD pipeline or webhooks (the image is built on the instance, GitOps as decided); zero-downtime deploys; reference configurations for proxies other than Apache; rotating `SESSION_SECRET`.

## Capabilities

### New Capabilities

- `security-headers`: the headers every response of the application carries.
- `production-deployment`: the deploy command and its health gate, the stack's restart policy and healthcheck, the reverse-proxy reference configuration.

### Modified Capabilities

None. `project-skeleton`'s compose and one-command stack requirements are unchanged; the restart policy and the healthcheck are added beside them.

## Impact

- `app/src/main.ts`, `app/src/api/security-headers.ts` (new) — the headers, registered before the shell and the session.
- `app/package.json` — `helmet`, pinned by the lockfile.
- `app/src/api/health.controller.ts` — the health route is marked `@Public()`.
- `app/src/shell.spec.ts`, `app/src/api/health.controller.spec.ts`, `app/src/assets/assets.controller.spec.ts` — the headers asserted on each adapter's responses.
- `deploy/deploy.sh`, `deploy/apache/dm-assistant.conf` (new).
- `docker-compose.yml` — `restart:` on both services, `healthcheck:` on `app`.
- `.github/workflows/ci.yml` — installs Apache to run the reference configuration's syntax check.
- `docs/deployment.md` (new), `docs/mcp.md`, `README.md`, `ARCHITECTURE.md` §1, §8 and §9, `.env.example`.
- Unchanged: the CSP applies to the same build and the same API; no frontend code is expected to change — if the browser console reports a violation, the directive is examined before it is loosened (design.md, decision 2).
