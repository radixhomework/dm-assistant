## Context

See proposal.md for motivation. What shapes the approach:

- `main.ts` creates the Nest application, then registers, in order: the body parsers, the static shell (`registerShell`), the session middleware, and Nest's routes. A middleware registered before all of them sees every response, the shell's and the 404's included.
- No middleware sets any header today. Asset responses add `X-Content-Type-Options: nosniff` themselves.
- The frontend loads its two fonts from `fonts.googleapis.com` (stylesheet) and `fonts.gstatic.com` (files). It writes inline `style` attributes (the date picker's position, the calendar's grid, TipTap's prose) and a stylesheet uses `data:` SVG masks. No inline script, no `eval`, no frame, no object URL.
- The deployment compose publishes `${APP_PORT}:3000` and carries no `restart:` and no healthcheck on `app`. `GET /api/health` answers `{ status: "ok" }` without touching the database, but behind the session guard: `401` without a session (observed on 2026-12-26). `GET /api/bootstrap` reads the database and is public.
- `README.md` holds an Apache excerpt; `docs/mcp.md`'s "For the operator" lists what a proxy must fulfil. `ARCHITECTURE.md` §9 lists the requirements generically.
- The Vite dev server is a different process from the application and is not touched.

## Goals / Non-Goals

**Goals**
- One place for the headers, tested by the application's own specs, for every operator and every proxy.
- A deploy whose result is a command's exit code.
- An operator who runs Apache can deploy from the repository alone.

**Non-Goals**
- A Content Security Policy reported to a collector (no endpoint, no third party).
- Configuring TLS certificates: the reference configuration names where they are, not how they are obtained.
- Making `/api/health` a readiness probe: the shell is served when the database is down by design, and the probe stays a liveness one.

## Decisions

1. **The application sets the headers, not the proxy.** One middleware (`helmet`, registered right after `NestFactory.create`, before the body parsers and the shell) sets them on every response of the process. `ARCHITECTURE.md` §8 moves them from the reverse proxy to the application: an operator cannot forget them, they are asserted in CI, and they are the same behind Apache, Nginx, Caddy or no proxy at all. A proxy that sets its own simply overwrites on the way out. *Alternative: a `ProxyPass`-time header block in the reference proxy — rejected: it protects the one proxy that was written, and nothing checks it.*

2. **A strict policy, examined before it is loosened.** `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self' https://fonts.googleapis.com https://fonts.gstatic.com; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`. Inline styles are allowed — the components use them, and a style attribute cannot execute; inline script is not. The `data:` images are the stylesheet's SVG masks. `worker-src` and `manifest-src` are there for the service worker and the manifest of the `offline-shell` change. The two font hosts appear in `connect-src` too (review of PR #26): the service worker's own cache-first route, and the first-visit keeping in `app-web/src/pwa/theme-fonts.ts`, fetch a font file or stylesheet themselves when the cache has no copy — a request the document's `style-src` and `font-src` do not cover, which a populated cache would hide until it misses. If the browser console reports a violation during the by-hand check, the task is to find which directive the resource belongs to and why it is needed, not to widen `default-src`. The exact directives are the middleware's configuration and are asserted by a spec.

3. **HSTS from the application too.** `max-age=31536000`, no `includeSubDomains`, no `preload`. Over plain HTTP a browser ignores it, so the local stack is unaffected; over TLS it protects every deployment without a proxy step. `preload` and `includeSubDomains` are the operator's to add at the proxy — they commit other hostnames and other sites.

4. **The deploy gate reads the database, not the health endpoint.** `deploy/deploy.sh`: check the required variables (`SESSION_SECRET`, `COOKIE_SECURE`, the database and storage ones), `docker compose build app`, `docker compose up -d`, then poll `GET /api/bootstrap` on the application port until it answers 200 — 120 s by default — and on failure print `docker compose logs --tail 100 app` and exit 1. `/api/health` would pass while the instance is unusable: the shell is served on purpose when the database is down. *Alternative: `docker compose up --wait` alone — rejected: it waits on the healthcheck, which is the liveness probe.*

5. **`restart: unless-stopped` on both services, a liveness healthcheck on `app` — and a public health endpoint to probe.** The policy restarts a container that crashes and respects an operator's `stop` (which is what a `docker compose kill` counts as: the by-hand check kills the process from inside the container). The healthcheck polls `/api/health` from inside the container with Node's own `fetch` (no curl in the image), with a start period long enough for a migration. That route answers `401` to a request without a session today — it is not marked `@Public()` — so the healthcheck would never pass: the change makes it public first (a liveness probe carries no session and reports nothing sensitive: `{ status: "ok" }`), with a spec. Postgres keeps its `pg_isready` probe. `depends_on: service_healthy` and the cold start are unchanged.

6. **The Apache reference configuration lives in the repository.** `deploy/apache/dm-assistant.conf`: a `<VirtualHost *:443>` with the certificate's paths as named placeholders, `ProxyPreserveHost On`, `RequestHeader set X-Forwarded-Proto "https"`, `ProxyPass / http://127.0.0.1:<APP_PORT>/`, a location for `/mcp` that flushes packets as they come (`flushpackets=on`), no request body limit below the instance's maximum and timeouts sized for it, and a `*:80` virtual host that redirects to HTTPS. The application port is bound to the proxy's host through `APP_PORT` as `docs/mcp.md` already documents. Its syntax is checked in CI with `apache2ctl -t`. The DM runs Apache (2026-12-25); the generic requirements stay in `ARCHITECTURE.md` §9 for any other proxy. *Alternative: Caddy and its automatic TLS — rejected: not the DM's proxy.*

7. **`docs/deployment.md` replaces the README's deployment prose.** The steps: the checkout on the instance, `.env`, the proxy, `deploy/deploy.sh`, how to read a failure, how to roll back (check out the previous commit, deploy again — every migration is additive), how to update. README keeps a pointer.

## Risks / Trade-offs

- [A component starts needing a resource the policy refuses] → The by-hand check on every surface is a task, and the failure is loud in the browser console; a new host in the policy is a reviewed change, not an accident.
- [Inline styles remain allowed] → A style attribute cannot execute script; removing `unsafe-inline` would need nonces or hashes through Vite and TipTap. Not worth it for the gain.
- [HSTS from the application commits an instance to TLS for a year once visited] → Only over HTTPS, which is the deployment's only intended exposure; an operator who served an instance over HTTP for years and turns TLS on chose that moment.
- [`restart: unless-stopped` restarts a container that exits on a failing migration] → It loops, visibly, in `docker ps` and the logs name the migration; the deploy command fails on its gate. A crash loop is the intended loud failure.
- [The reference configuration's by-hand check needs TLS certificates] → The check runs on the local stack with a self-signed certificate; the task records how.
- [Two changes touch `shell.ts` and the shell specs] → `offline-shell` touches the cache policy of the entry files, this one only asserts headers; merged in either order, the conflicts are line-level.

## Migration Plan

No schema or API change. Deploy = the new command, once it exists: before it, the paragraph of prose as today. Rollback = the previous image; the headers disappear with it and nothing depends on them.

## Open Questions

- None.
