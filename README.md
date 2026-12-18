# DM Assistant

Self-hosted webapp (PWA + MCP server) for Dungeon Masters: one world per
instance, structured lore records, coherence audit — and an assistant that
creates nothing but flags what needs attention. See `PRODUCT.md`,
`ARCHITECTURE.md`, `GOVERNANCE.md` and `AGENTS.md`.

## Development (WSL)

Node 26 LTS via nvm, npm workspaces. Docker + Compose live in WSL.

```bash
# 1. install
. ~/.nvm/nvm.sh && nvm use
npm install

# 2. work without Docker (hot reload)
npm run db:migrate -w app   # needs DATABASE_URL pointing at a reachable postgres
npm run dev -w app-web      # Vite on :5173, proxies /api to :3000
npm run dev                 # ...run the API with nest start --watch in another terminal

# 3. the local stack (single door, production-style build)
cp .env.example .env
docker compose -f docker-compose.yml -f docker-compose-local.yml up -d --build
# shell on http://localhost:3000, health at /api/health, MCP at /mcp

# 4. database migrations
docker compose up -d postgres
docker compose run --rm app npm run db:migrate -w app
```

`docker-compose.yml` is the deployment stack: the app and Postgres, with
every variable taken from `.env` and no default, and storage on an
S3-compatible store configured outside the compose (`docs/assets.md`).
`docker-compose-local.yml` is the development override that adds an
internal MinIO so assets work without an S3 account — it is never part
of a deployment.

## Quality gate

```bash
npm run build && npm run lint && npm run typecheck && npm run test
```

CI runs the same steps on every push and pull request.

The database-backed specs truncate the database they run against, so the
suite starts its own throwaway Postgres and MinIO (Testcontainers) and
never picks a database on its own: it needs a reachable Docker daemon,
or an explicit `DM_TEST_DATABASE_URL` — see `docs/testing.md`.
