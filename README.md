# DM Assistant

Self-hosted webapp (PWA + MCP server) for Dungeon Masters: one world per
instance, structured lore records, coherence audit — and an assistant that
creates nothing but flags what needs attention. See `PRODUCT.md`,
`ARCHITECTURE.md`, `GOVERNANCE.md` and `AGENTS.md`.

## Development

Node 26 LTS via nvm, npm workspaces. Docker + Compose are required.

```bash
# 1. install
. ~/.nvm/nvm.sh && nvm use
npm install

# 2. work without Docker (hot reload)
npm run dev -w app-web      # Vite on :5173, proxies /api to :3000
npm run dev                 # ...run the API with nest start --watch in another terminal

# 3. the local stack (single door, production-style build)
cp .env.example .env
docker compose -f docker-compose.yml -f docker-compose-local.yml up -d --build
# shell on http://localhost:3000, health at /api/health, MCP at /mcp
```

The application applies the pending database migrations at its startup,
before it serves: a stack started on an empty database is ready, and
leads to the setup wizard. A migration that fails stops the startup and
names the migration; the database is left as it was.

`npm run db:migrate -w app` runs the migrations alone — for a database
the application does not start on (`DATABASE_URL` must point at a
reachable Postgres).

`docker-compose.yml` is the deployment stack: the app and Postgres, with
every variable taken from `.env` and no default, and storage on an
S3-compatible store configured outside the compose (`docs/assets.md`).
`docker-compose-local.yml` is the development override that adds an
internal MinIO so assets work without an S3 account — it is never part
of a deployment.

### Install and offline

The application is an installable PWA. After one visit, its shell — the
page, the scripts, the styles, the icons and the fonts — opens without
a network; it then says that the application is not answering and
offers to retry. The service worker's cache stores no API response, so
reading and editing need the network; the browser's ordinary HTTP
cache still keeps the asset images already viewed. A deployment never
reloads an open tab — an edit in progress is not lost. A tab that was
open during the deployment gets the new version at the next start; an
application that was closed during it shows the previous version once,
then the new one at the following start.

### Reverse proxy

### Reverse proxy

A deployment puts a reverse proxy in front of the application (see
`ARCHITECTURE.md` §9 for what it must fulfill). One point bites on a
fresh instance: the session cookie is `Secure` in a deployment
(`COOKIE_SECURE=true`), and the application sets it only on a request it
sees as HTTPS. It knows the scheme only through the `X-Forwarded-Proto`
header, and believes that header only when `TRUST_PROXY_HOPS` is set in
`.env`. Without it the login answers 200, no cookie is set, and every
request after it is a 401.

With Apache, the modules `proxy`, `proxy_http` and `headers` are needed
(`RequestHeader` comes from the last one):

```bash
a2enmod proxy proxy_http headers
```

```apache
ProxyPreserveHost On
RequestHeader set X-Forwarded-Proto "https"
ProxyPass        / http://127.0.0.1:3000/
ProxyPassReverse / http://127.0.0.1:3000/
```

Nginx and Caddy forward the scheme by default (`proxy_set_header
X-Forwarded-Proto $scheme;` is the explicit form under Nginx); either
way `TRUST_PROXY_HOPS=1` stays required in `.env`.

## Backups

The application backs itself up into one archive — the database and every
image — stored on the same S3-compatible store as the images, in a bucket
of its own: every day on a schedule, to cover an infrastructure failure,
and on request, to undo an upgrade or carry the world to another
environment. Both are off until `BACKUP_S3_BUCKET` is set; the local stack
turns them on by default. An administrator sees the state of the backups,
starts a backup on demand and downloads it from **Admin → Backups**.

The procedure, the configuration and the monthly drill are in
[`docs/backup-restore.md`](docs/backup-restore.md).

## Quality gate

```bash
npm run build && npm run lint && npm run typecheck && npm run test
```

CI runs the same steps on every push and pull request.

The database-backed specs truncate the database they run against, so the
suite starts its own throwaway Postgres and MinIO (Testcontainers) and
never picks a database on its own: it needs a reachable Docker daemon,
or an explicit `DM_TEST_DATABASE_URL` — see `docs/testing.md`.
