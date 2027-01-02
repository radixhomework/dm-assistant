# ARCHITECTURE.md

## 1. Overview

```
Internet ──> TLS reverse proxy (operator's choice: TLS, headers, cache, rate limit)
                 │
                 ▼
        App container (NestJS)
        ├── Static PWA (React/Vite, build served by the app)
        ├── REST API /api (cookie sessions)
        ├── MCP  /mcp (Streamable HTTP, Bearer token)
        ├── Postgres (internal network, never exposed)
        └── S3-compatible store (hosted outside the compose, never exposed — backend gateway)
```

Principle: **a single door**. The reverse proxy only sees the app container; Postgres and S3 are invisible implementation details, no URL mentions them.

## 2. Structuring decisions

| Domain | Choice | Reasons | Rejected alternatives |
|---|---|---|---|
| Software architecture | **Modulith** NestJS, light hexagonal boundary | One process, a small circle of DMs; explicit boundaries without network cost | SOA/microservices, tactical DDD (overkill) |
| Frontend | **React + Vite + TS**, TanStack Query/Router, Tailwind with hand-rolled controls (no component library) | Best editor ecosystem (ProseMirror/TipTap) | Vue/Svelte; CodeMirror 6 = plan B |
| Editor | **TipTap** + official `@tiptap/markdown` | WYSIWYG suited to the virtual keyboard, live-styled mentions | Raw markdown editing |
| UI i18n | **react-i18next**, fr + en catalogs, no hard-coded label | Ecosystem standard for React/Vite; every label exists in both languages from day 1 | Hard-coded strings, FormatJS, lingui, next-intl (Next.js-only) |
| Backend | **NestJS**, **Drizzle**, **Zod** as pivot, `@nestjs/schedule` | Bounded modules, SQL-first, one schema = API validation + forms + types | Prisma, bare Fastify, Redis/BullMQ |
| Tenancy | **One world per instance** (set up at the wizard); records carry the hierarchy (Campaign → Chapter → Scene, child→parent links); accounts `admin` / `dm` with blockable status, created by an administrator only | A personal tool: no multi-tenancy machinery; full access for authenticated accounts in P1 | Multi-world instances, full RBAC/ACL engine, public share links |
| Data | **Postgres**: typed columns + JSONB, `tsvector` (one fixed configuration) + `unaccent`, `pg_trgm` | Native hybrid model, single-configuration search over language-agnostic content, service already in place | SQLite (weak French FTS, service already there), pure document (typed relationships lost), CouchDB (offline not required) |
| Assets | **Internal S3 + backend gateway** (streaming), **sharp** thumbnails | S3 not exposed; ETag/immutable cache absorbs re-consultations | Presigned URLs (would require a reachable S3), map tiles (in-game presentation out of scope) |
| PWA auth | **Session cookie `httpOnly` `SameSite=Strict`** stored in Postgres | Instantly revocable, zero rotation to code, same origin | JWT (revocation is complicated, no gain in a single service) |
| MCP auth | **Opaque Bearer token** hashed in the database, per-DM, **restricted scope** (read/annotate/propose) | Standard MCP pattern; the scope materializes governance | JWT, OAuth |
| MCP | Official TypeScript SDK, **Streamable HTTP stateless**, under `/mcp` | Modern transport, no MCP-side session | Obsolete SSE, stdio (remote harness) |
| Deployment | docker-compose (app + postgres), image built at deploy time on the instance, TLS reverse proxy in front (operator's choice) | GitOps-friendly: the repo is the source of truth, no registry; proxy choice left to the operator; minimal maintenance | Kubernetes, Cloudflare (internal data), GHCR/registry pull (needless for a single instance) |

## 3. Frontend

- **PWA**: `vite-plugin-pwa` (Workbox, generated service worker). Offline = **the shell only**: the build output is precached (page, script, styles, manifest, icons) and the theme's fonts are runtime-cached on first load; no route under `/api` or `/mcp` is ever stored by the worker — **editing and reading online** (decisions: unconfirmed need, complexity avoided; shell-only confirmed on 2026-12-25). On the first visit, the page keeps the stylesheets and the font files the theme declares in that cache itself, since the worker does not control the page yet. A new version never takes an open tab over: the worker registers without `skipWaiting`/`clientsClaim`, and the version a tab discovered is served at the first start that finds no tab open (an application closed during the deployment shows the previous version once, then the new one). The server revalidates the entry files (`index.html`, `sw.js`, the manifest) on every request with `no-cache`.
- **Editor (TipTap)**: suggestion-plugin `@` mentions (word-start rule, slug charset, live-styled; title resolved dynamically at render time; deleted entity → dead-link mark), round-trip acceptance test from day 1 — an empty diff on a real template is the bar. Plan B: CodeMirror 6 (raw markdown + custom completion, perfect round-trip by construction). Calendar date nodes have two canonical forms (decision of 2026-12-31): dated `[[date:Y-M-D]]` (month and day optional) and year-less `[[date:--M-D]]` (day optional — the ISO 8601 reduced-precision form of a date without a year, so it never collides with a negative year such as `[[date:-120-07]]`); the `/month-day` shortcut and the picker on an empty year insert the year-less one.
- **Forms** generated from `packages/schemas` (Zod) — the templates and catalogs in `templates/` define fields, order, predefined value lists (enums). A pick list without an intrinsic order reads alphabetically by its translated label in the UI language (`useLabelCompare`, an `Intl.Collator`): the Statistics block's Type, damage types and conditions, the Place type, the Import catalogs target; the ordered scales (size, rarity, alignment, play status) keep the template's order, and so does every enum select not named in `alphabeticalEnums`.
- **i18n**: `react-i18next`, catalogs `fr` + `en` committed together — every UI label exists in both languages; API errors return stable codes, translated client-side; template-derived labels (Lore data) stay outside the catalogs. The SRD lists the application itself holds (the Statistics block's damage types, conditions and skills) are UI labels, not Lore data: they live in the catalogs under `enums.*`, and the record keeps the English SRD name as the stored value.
- **Visual theme — RadixHomeWork inheritance** (from `radixhomework.github.io`): fonts **Cormorant Garamond** (display, serif) and **Source Sans 3** (body) via Google Fonts; palette background `#FCFCFA`, surface `#D8D0BD` (parchment), text `#1E211C`, muted `#76604E`, primary `#4D5947` (moss green), accent `#9A7656` (patinated copper), radish accent `#8A5E61`, border `rgba(30, 33, 28, 0.20)`; flat style — no shadows, `translateY` hovers, `0.2s ease` transitions, 18px base / 1.7 line-height. UI work runs through the impeccable skills.
- External references: distinct channel ("Reference" button / command), catalogue grouped by source, badge at render time.

## 4. Backend — NestJS modules

```
entities · calendar · relationships · mentions · proposals · annotations · review
external-refs · assets · search · audit · auth · mcp · backups
```

- **Light hexagonal boundary**: two input adapters (REST, MCP) → the same application services → Drizzle repositories → Postgres/S3.
- **Golden rule**: the invariant "the MCP only ever creates proposals/annotations" lives **in the application service** (`createProposal`), not in the MCP controller — any new adapter inherits the guardrail.
- **Review**: an acceptance is the manual save of the proposed change. `ReviewService.accept` runs the record's save path (`EntitiesService.applyUpdate`, re-validated against the record as it stands) and the decision's write in one transaction, the record row locked before the proposal row. `ReviewModule` is reachable from the session adapter only: `McpModule` never imports it, and a module-graph spec pins it — the half of the double lock the closed tool list does not cover.
- **Mentions**: parsed on save (strict regex above) → `mentions` table; feeds backlinks, audit, graph.
- **Thumbnails**: sharp at upload (WebP, longest edge ≤ 1024 px, never upscaled), stored in S3 next to the original. sharp reads no stream (v0.35): the upload streams to S3, then the stored object is read back once and decoded — at most one file of the cap's size in memory per upload.
- **Assets**: an asset reference is the gateway path `/api/assets/<id>`, stored as a plain string in the fields. The type and dimensions come from decoding the stored bytes, never from what the client declared. The maximum upload size is an instance setting (`settings.max_upload_mb`, MB, 1–4096, default 50), read on every upload. Prose images are read server-side the way the editor reads them: its Markdown lexer (`marked`, behind `@tiptap/markdown`) with the tokenizers the editor registers — the typed-block and reference tokenizers are shared through `packages/schemas`, the table tokenizer comes from `@tiptap/extension-table` — and an HTML5 parser (`parse5`) for block-level HTML images.
- **Backups**: scheduled (`@nestjs/schedule`) and on demand, one pipeline, in the application process, one run at a time. One run: a `manifest.json` (format, kind, instant, last schema tag applied), `pg_dump` of the database as a child process — spooled to a temporary directory of the container, a tar header carrying its entry's size —, then every object of the asset bucket streamed under its key, all as one uncompressed tar (`tar-stream`) uploaded to the backup store as `<prefix>/scheduled/<stamp>.tar` or `<prefix>/manual/<stamp>.tar` (`@aws-sdk/lib-storage`, multipart, at most two 5 MB parts in memory); an empty `<stamp>.ok` completion marker once the archive is whole — an archive is a backup only with it; then, and only then, the cleanup of a scheduled run: the trash purge and the retention of marked archives (a backup on demand is never pruned). Nothing is destroyed before the marker. The last scheduled run's outcome is the `settings.last_backup` row; the backups on demand are the listing of `manual/` — a failed one leaves a `<stamp>.ko` with its reason — plus the runs in memory. Administrators read the state, start a backup (202, at most 3 an hour), download one (streamed as an attachment) and delete one through `api/admin/backups`. The mechanism is proven by `restore.integration.spec.ts`; the operator's procedure is `docs/backup-restore.md`.
- **Audit**: scheduled (`@nestjs/schedule`) + on demand, report-only — it detects, the DM resolves: dead links, orphans, template violations (Zod schema validated against `fields`), asset anomalies (the `assets` table against the stored S3 objects, both directions), `[TO BE SPECIFIED]` inventory.

## 5. Data

```
users            (id, email UNIQUE, display_name, password_hash, role: admin|dm, status: active|blocked, created_at)
entities         (id, slug UNIQUE, type, perimeter, title, tags[],
                  fields JSONB, created_by → users NULL, source_id → catalog_sources NULL,
                  search_vector tsvector, created_at, updated_at)
relationships    (from_id → entities, to_id → entities, kind)
mentions         (entity_id → entities, target_slug)
proposals        (entity_id → entities ON DELETE CASCADE, content JSONB, justification,
                  status: proposed|accepted|rejected, source_token_id → mcp_tokens NULL,
                  created_by → users NULL, created_at, decided_at NULL, decided_by → users NULL)
annotations      (entity_id → entities ON DELETE CASCADE, kind 'coherence', message,
                  source_token_id → mcp_tokens NULL, created_by → users NULL,
                  created_at, resolved_at NULL, resolved_by → users NULL)
external_sources (id, name, url_template, enabled)
external_refs    (source_id → external_sources, kind, name, url)
folders          (id, name unique-ci, created_at)
assets           (id, s3_key, thumbnail_key, file_name, content_type, size, width, height,
                  folder_id -> folders ON DELETE SET NULL,
                  uploaded_by → users NULL, uploaded_at)
asset_references (entity_id → entities, asset_id → assets; PRIMARY KEY (entity_id, asset_id))
mcp_tokens       (id, account_id → users ON DELETE CASCADE, name, token_hash UNIQUE,
                  scope: read|annotate|propose, lifetime_days, created_at, expires_at,
                  revoked_at NULL)
sessions         (id, user_id → users, data, expires_at)
settings         (key UNIQUE, value JSONB, updated_at)
```

- Indexes: GIN on `fields`, `tags[]`, `mentions.target_slug`, `search_vector`; `pg_trgm` on `title`/`slug` (autocompletion).
- Full-text search: `search_vector tsvector` on `entities`, maintained by the application service on every write (no trigger — the indexed field set is template-driven) from the title (weight A) and the text values of the template-declared fields (weight B), with ONE fixed text-search configuration (`simple_unaccent`, no multilingual search — content is whatever language the DM wrote it in; decision of 2026-11-09); `unaccent` always applied.
- Auto-computed views = SQL queries over `entities` + `fields` (the six templates of that type).
- Versioned Drizzle migrations, applied by the application at its startup — before it registers the shell, the session or its listener, in one transaction: a failing migration leaves the database as it was and stops the process, naming the migration. `npm run db:migrate -w app` runs them alone. Daily backup run by the application itself (`backups` module): `pg_dump` streamed to the backup store, its completion marker, the retention — **restore tested periodically** (`docs/backup-restore.md`).
- Hierarchy via relationships (child→parent kinds); the children of a record display at the end of its sheet through backlinks; play tracking lives on Scene records, derived upward.
- The calendar definition lives in `settings`; `entities.slug` is unique per instance and immutable; the filter lives in the repositories — no unfiltered path (access model being finalized); concurrent edits resolve last-write-wins — records are not versioned (decision of 2026-11-21: no snapshot table keeps the trail).
- **Slugs of the hierarchy types** (decision of 2026-12-31): a campaign, a chapter and a scene carry their type as a prefix (`campaign-…`, `chapter-…`, `scene-…`), so they never compete with a Lore record of the same title. The creation forms pre-fill the prefix and the application service guarantees it on every creation (`withSlugPrefix`, in `packages/schemas`); migration 0018 brought the existing records under the rule and rewrote the mentions of the renamed ones — the mention table, the `@slug` text of the referencing prose and the pending proposals — so none became a dead link.

## 6. Assets and S3 gateway

- `PUT /api/assets/:id/:fileName`: the body streams to S3 (parsers disabled on these routes, zero in-memory buffering of the original). The id is a UUID chosen by the client and never reused — an upload over an existing id is refused, so an asset is never rewritten. Type whitelist: PNG, JPEG and WebP, decided by decoding the bytes ("map sources" parked until a format is defined); a refusal leaves no object. Session auth.
- Size cap: an instance setting (Admin > Instance, default 50 MB). A declared `Content-Length` above it is refused before any byte moves; a body that crosses it in flight is aborted. A client that sends no length (browsers always do) is spooled to a temporary file first — S3 takes a stream only against a known length. A refused upload's unread bytes are drained so the client reads the reason instead of a reset connection.
- `GET /api/assets/:id` and `/thumbnail`: S3 stream → client, native S3 ETag (`If-None-Match` → 304), `Cache-Control: private, max-age=31536000, immutable`; proxy-level caching optional.
- `DELETE /api/assets/:id`: session auth; refused while records reference the asset — the service answers with the records, the database (`asset_references.asset_id ON DELETE RESTRICT`) holds the invariant. While a backup bucket is configured, the objects are not destroyed at once: each is copied server-side to `trash/<key>` in the asset bucket, then its original deleted — a dump being taken may still reference it. A backup run that completes destroys the trash objects trashed before it began. Without a bucket the objects are destroyed at once.
- **Folders** (asset-folders capability): flat, named groups — pure organization metadata on the asset row (`assets.folder_id`). The gateway path never carries the folder, so moving an asset never breaks a record reference; deleting a folder returns its assets to uncategorized (ON DELETE SET NULL) and never deletes one. Every authenticated account manages folders, like assets.
- Exact Content-Type re-served + `X-Content-Type-Options: nosniff` + controlled `Content-Disposition` (SVG excluded from the whitelist).
- Storage: `@aws-sdk/client-s3`, path-style, custom endpoint — MinIO through the local compose override, any S3-compatible store in deployment. HTTP keep-alive (reused agent); the bucket is created on first use. Asset uploads = simple PUT; chunked upload = parking lot. The backup archive alone streams as a multipart upload (`@aws-sdk/lib-storage`), aborted on failure. The backup store is reached with the same client: the bucket is `BACKUP_S3_BUCKET`, the layout `<prefix>/scheduled/` and `<prefix>/manual/`.
- `docs/assets.md` documents the endpoints and the operator setup.

## 7. MCP

- Streamable HTTP stateless transport, path `/mcp`, Bearer token required. A request without a live token of an active account is refused with 401 before any MCP handling.
- Tools: `search_records(query, type)` · `get_record(slug)` · `list_type(type)` · `list_tags()` · `list_missing()` · `annotate(slug, message)` · `propose_modification(slug, content, justification)`. The list is closed — a spec pins it to exactly these seven names.
- Tokens are per-DM: each account creates, lists, rotates, revokes and deletes its own from the account page (secret shown once, only its SHA-256 stored). A token carries a lifetime in days and expires; a rotation replaces the secret — the previous one dies at once — and restarts the lifetime; a revoked token is not rotatable. The scope is a single cumulative **level** — `read` < `annotate` < `propose` — not a set of flags. Every tool result is scoped to the owner account's access (today the P1 rule: the whole world; owner or share grant once that model lands).
- **No direct-write tool** — guaranteed by the token scope *and* by the application service (double lock): the adapter checks the scope before a tool runs, and `ProposalsService.create` / `AnnotationsService.create` re-check it themselves whatever adapter called them. Neither service writes a record.
- A proposal's content is the edit form's vocabulary (`{ title?, tags?, fields? }`, only what changes), validated merged over the record as it stands at creation; the review re-validates at accept time.
- **Review — the session's alone**: `GET /api/review?state=pending|decided` (the items awaiting decision, or the history, capped at 100 per kind), `GET /api/review/counts` (what the header entry shows), `GET /api/records/:slug/review` (one record's items), and three decisions: `POST /api/review/proposals/:id/accept`, `POST /api/review/proposals/:id/reject`, `POST /api/review/annotations/:id/resolve`. Accepting is the manual save of the proposed change — merged over the record as it stands, through the record's own save path, refused with the codes a manual save returns, and the proposal then stays awaiting — with the decision recorded in the same transaction. Rejecting and resolving write nothing but the item. Every route sits behind the session guard and none exists as an MCP tool: a harness never reaches a decision. A decision records the account and the time (`decided_at`, `decided_by`, `resolved_by`); a deleted account clears the reference and keeps the item.
- Rate limiting is **opt-in** (`@nestjs/throttler` behind an `OptInThrottlerGuard`): a route is limited only where `@Throttle` stands — `/mcp` at 120 requests per minute per client address (`MCP_THROTTLE`), token minting at 10 per minute, plus login, first-startup and upload. The limiter keys a route behind the session guard on its account and a public route on the client address: behind the reverse proxy, set `TRUST_PROXY_HOPS=1`.
- `external_refs` holds deep links only — one URL per (source, kind, name), no content copied from the external sites: sources registered by an administrator, entries added by hand or imported in bulk from a JSON file, badges at render time and the Reference channel.
- Catalog imports (`srd-catalog-import`) run from the admin panel on a local JSON file, as a human action launched by the DM — never triggered by the AI, never scheduled.

## 8. Auth and security

- argon2id; rate limit on login and `/mcp` (opt-in throttler, §7); sessions `connect-pg-simple` (Postgres).
- First-startup wizard creates the administrator account **and the world** (name); **accounts are created by an administrator only** (admin panel — no self-service registration), login rate-limited; admins block/unblock accounts in the admin panel. Roles `admin` / `dm`, status `active` / `blocked`. Every data path is access-filtered in the repositories — no unfiltered query.
- Same origin (app + API served by the same container) → `SameSite=Strict` covers CSRF, no open CORS.
- Nothing sensitive in the PWA build (static public shell, data behind auth): the shell is served before any session is read, so a visitor whose session cannot be read still gets the page that says the application is not answering.
- Security headers at the reverse proxy: HSTS, tight CSP, `X-Content-Type-Options`.

## 9. Deployment and operations

- **docker-compose** (deployment stack): services `app` (NestJS, serves API + MCP + PWA build) and `postgres` (internal network only). It holds no object store: the application is configured against an S3-compatible storage hosted outside the compose (`S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`), and the reverse proxy exists outside the compose too. The compose gives no variable a default — every one comes from `.env`. `docker-compose-local.yml` is the development override that adds a `minio` service (asset storage, pinned by digest, internal network only) with local defaults; it is never part of a deployment.
- **Reverse proxy** (choice of the operator — Apache, Nginx, Caddy, …): any proxy works as long as it fulfills these requirements — TLS termination; **the application port (`APP_PORT`) reachable from the proxy only** — loopback or a private allowlist — since the trusted-hop setting makes the application believe the address the proxy forwards; request body limit ≥ the instance's maximum upload size (`settings.max_upload_mb`); timeouts sized for large uploads (4G); response buffering disabled on `/mcp` — Streamable HTTP reacts badly to proxy buffering.
- **CI**: GitHub Actions runs tests and build checks against service containers (Postgres, MinIO for the asset-gateway integration specs) — no image publication.
- **Deploy**: on the instance, pulling the repo rebuilds the image and restarts the stack (GitOps — the repo is the source of truth, no registry). The new image migrates the database at its startup before it serves; there is no migration step to run by hand, and a stack started on an empty database is ready (it leads to the setup wizard).
- **Backups**: non-negotiable, run by the application itself — no host cron and no added compose service. Four variables: `BACKUP_S3_BUCKET` (empty: the scheduled backup is off), `BACKUP_S3_PREFIX` (`dm-assistant`), `BACKUP_CRON` (`0 3 * * *`), `BACKUP_KEEP` (14; 0 keeps every archive — it counts the scheduled ones, a backup on demand is kept until it is deleted). The deployment compose passes the bucket as the environment sets it and the three others with the application's own defaults; the development override defaults the bucket. The store is the assets' own (`S3_*`), the bucket is created on first use. Procedure and drill: `docs/backup-restore.md`.

## 10. Known risks and mitigations

1. **TipTap markdown round-trip** (known bugs: hard breaks, tables, fences) → empty-diff acceptance test from day 1 on real templates; plan B CodeMirror 6. **Retired 2026-11-08** by the round-trip-spike change: corpus + custom-node probe pass byte-for-byte under `@tiptap/markdown` 3.33 (stable); non-canonical input normalizes once on first save (hard-break spelling, autolinks, table padding, blank-line runs — evidence in the change's design.md Verdict). The round-trip harness in `app-web/src/editor/round-trip/` gates the build from now on.
2. **MCP behind the reverse proxy** (proxy buffering) → buffering disabled on `/mcp` validated during the first week.
3. ~~Offline editing~~ — ruled out by decision (see `PRODUCT.md` §4).

## 11. Parking lot

"Map source" file formats in the upload whitelist · clickable map markers (`markers(asset_id, x, y, target_slug)` + PWA overlay) · centralized OIDC · chunked upload (relayed S3 multipart) · 2FA · intercalary days · multiple moons · dice-roll formatting · record aliases.
