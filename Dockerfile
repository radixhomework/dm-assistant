# Build the whole workspace (schemas -> app-web -> app)
FROM node:26-slim AS build
WORKDIR /repo
COPY package.json package-lock.json ./
COPY packages/schemas/package.json packages/schemas/
COPY app/package.json app/
COPY app-web/package.json app-web/
RUN npm ci --no-audit --no-fund
COPY tsconfig.base.json eslint.config.mjs ./
COPY packages/schemas packages/schemas
COPY app app
COPY app-web app-web
ARG VITE_UI_LOCALE=en
ENV VITE_UI_LOCALE=${VITE_UI_LOCALE}
RUN npm run build

# Runtime: the single door — one Node process serves /api, /mcp and the shell
FROM node:26-slim
ENV NODE_ENV=production
WORKDIR /repo
# pg_dump, of the database server's major (postgres:19 in the compose): the
# application streams the database dump itself (docs/backup-restore.md).
# The node image ships no PostgreSQL client and Debian's own archive stops
# at an older major, so the package comes from PostgreSQL's repository —
# HTTPS-only, and the slim image carries no CA store, hence the first
# install. The repository's signing key is pinned in this repository
# (fingerprint B97B 0AFC AA1A 47F0 44F2 44A0 7FCC 7D46 ACCC 4CF8), never
# fetched at build time. A server major bump must bump the package with
# it: pg_dump refuses a server newer than itself. Before the copy, so
# source changes do not re-run apt.
COPY docker/apt.postgresql.org.asc /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt $(. /etc/os-release && echo "$VERSION_CODENAME")-pgdg main" \
      > /etc/apt/sources.list.d/pgdg.list \
    && apt-get update \
    && apt-get install -y --no-install-recommends postgresql-client-19 \
    && rm -rf /var/lib/apt/lists/*
COPY --from=build /repo /repo
EXPOSE 3000
CMD ["node", "app/dist/main.js"]
