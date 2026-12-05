Implementation rounds — one branch per round, merged to main at round end (branches live days, not the whole phase): **R1** `feat/search-foundations` = groups 1, 2, 9 · **R2** `feat/record-tags` = groups 3, 10 · **R3** `feat/catalog-sources-import` = groups 4, 5, 8.1–8.2, 11 · **R4** `feat/external-references` = groups 7, 8.3–8.4, 12 (7.4, 8.4, 12.3–12.4 added by the DM feedback of 2026-11-29) · **R5** `feat/gap-inventory` = groups 6, 13, 14. Each round ships its own migration and keeps main deployable; the change is archived after R5.

## 1. Database and shared foundation

- [x] 1.1 Drizzle migration (round 1): `CREATE EXTENSION IF NOT EXISTS unaccent`, create the `simple_unaccent` text-search configuration, add `entities.search_vector tsvector` with GIN index — verify with a migration test on a fresh database
- [x] 1.2 Shared text-field extraction helper in `app/src/search/` (prose + short-text string values from `fields`, driven by the `packages/schemas` registry) and `buildSearchVector(record)` (weighted title A / fields B, `simple_unaccent` config) with unit tests — accent folding covered (`ecole` → `École`)
- [x] 1.3 Backfill `search_vector` for existing records in the round-1 migration through the shared helper — verify by running the migration on a seeded database and asserting vectors match freshly computed ones

## 2. Full-text search backend

- [x] 2.1 Search service: query path (`search_vector @@ websearch_to_tsquery` OR title ILIKE), type and tag filters, `ts_rank` ordering with ILIKE-only matches appended, `ts_headline` snippets with explicit delimiters — unit tests over the acceptance scenarios (accent-insensitive, field-content match, non-text not matched, ranked results, filters, empty result)
- [x] 2.2 REST endpoint `GET /api/search?q=&type=&tag=` with auth guard, stable response shape (slug, title, type, perimeter, tags, snippet) — controller tests for auth, filters and empty-query behavior
- [x] 2.3 Wire vector maintenance into the entities service create/update paths (same transaction, helper reuse) and verify with service tests: fresh saves are searchable, removed text no longer matches

## 3. Tags backend

- [x] 3.1 Tag normalization in the entities service (trim, lowercase, collapse internal whitespace, drop empties, dedupe) with unit tests covering the `Forêt`/`forêt` dedup case
- [x] 3.2 Tag inventory endpoint `GET /api/tags` (distinct tags with record counts, alphabetical, authenticated for all DM accounts — feeds filters, completions and the admin Tags tab) — controller test asserting counts and ordering
- [x] 3.3 Admin tag management endpoints: rename (instance-wide rewrite with dedup pass) and merge (absorb into a target tag, dedup, one transaction, touched-record count reported) — service tests for rename propagation, the both-tags-present dedup case and merge; controller tests for admin gating

## 4. Named sources and non-editability backend

- [x] 4.1 Drizzle migration (round 3): create `catalog_sources` (seeded with the built-in Internal / Interne source) and add `entities.source_id` FK — verify with a migration test on a fresh database
- [x] 4.2 Source registry service + endpoints: create/rename/disable external sources (admin only), built-in Internal source immutable and non-disableable, list for import selection and badges — controller tests for admin gating and the Internal invariants
- [x] 4.3 `source` binding in the entities service: catalog-type creation always binds the Internal source (client-supplied source refused), source immutable on update, entity responses carry the source (id, name, internal/external) — service tests for the default and the immutability
<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:6eb03d62f7cec70b9768ad2d6d066967bfa0f16c1be9ff3b4aedb9a69ee6e438 -->

- [x] 4.4 Source-data read-only guard in the service: source-derived field updates, per-record tag updates and deletion rejected for catalog records bound to an external source, DM-authored fields (Pitch, Private description) stay editable, stable error code, Internal records unaffected — service tests for each case

<!-- /coderabbit-ai-generated:v1 -->
- [x] 4.5 Error codes added to the stable-codes list and translated in both i18n catalogs — verify the fr and en entries exist

## 5. Open5e import service and admin UI

- [x] 5.1 Open5e shape schemas + mappers in `packages/schemas` (object shape: `name`, `key`/`slug`, `descriptions[]`/`desc`; bare array or paginated envelope accepted; mapping name → title, key → slug, document descriptions → Public description, Pitch/Private untouched) with tests rejecting malformed elements — export and document against Open5e v2 (`srd-2024`)
- [x] 5.2 Unit-conversion helper `convertSrdUnits` in `packages/schemas` (barème: 5 ft = 1.5 m · 1 mile = 1.5 km · 1 lb = 500 g · 1 gal = 4 l; identity when the world uses imperial) with conversion tests — verify fractional results stay exact (30 ft → 9 m)
- [x] 5.3 Import service with dry-run/confirm protocol: parse → validate → map → match by slug → preview classification (new / same-source overwrite pre-checked / different-provenance conflict opt-in with rebind on confirm / slug-collision skipped with reasons); confirm executes one transactional write of the accepted set with unit conversion and a created/updated/skipped report — service tests for each preview class, the never-blocked behavior and transactional execution
- [x] 5.4 Admin-only import endpoint: file upload (multipart, size cap) and endpoint URL modes (server-side HTTPS fetch, private-address refusal, pagination page cap) — controller tests for admin gating, SSRF refusal and envelope pagination *(2026-11-29: the endpoint-URL origin is dormant at the DM's request — file-only until a later roadmap phase, stable `import_url_disabled` code, guarded implementation preserved)*
- [x] 5.5 Import catalogs tab in the admin panel: origin picker (file/URL), catalog + source selection, preview list with per-item checkboxes, select-all control and skip reasons, confirm + report display — component tests for the preview classes, the select-all behavior and the confirm flow
- [x] 5.6 `docs/srd-import.md` documenting the Open5e format, mapping, endpoint examples (`document=srd-2024`), matching rules and the UI flow (human action, charter rule 6) — verify the documented example passes the shape schemas

## 6. Gap inventory backend

- [x] 6.1 Marker detection service in `app/src/audit/` (case-sensitive regex `\[TO BE SPECIFIED(?::[^\]]*)?\]` over prose/short-text values, reuse of the extraction helper) with unit tests for annotated, bare and non-marker bracketed text
- [x] 6.2 Inventory endpoint `GET /api/gaps?type=` returning markers grouped by record with field label, note and counts — controller tests for grouping, type filter and empty inventory
- [x] 6.3 Scanned text settled (round 5 review, DM decision 2026-12-05): the `era` of a calendar date joins the prose and short-text keys, in the inventory and in the search index; the free numeric strings stay out — unit and service tests for both, the `0012_search_era_backfill` migration with its fresh-database spec, the drift guard extended to it, the inventory page labelling the date field then the era

## 7. External references backend

- [x] 7.1 Drizzle migration (round 4): create `external_sources` and `external_refs` (ARCHITECTURE §5 shape) — verify with a migration test on a fresh database
- [x] 7.2 Sources + entries service and endpoints: source CRUD (admin), entry CRUD (admin) with URL-template prefill, bulk JSON import per source (update same-kind+name, create otherwise, never delete, report), DM-wide read endpoint (list/search with source, kind, name filters; disabled sources excluded) — controller and service tests for each rule
- [x] 7.3 Reference-entry JSON schema in `packages/schemas` + badge-matching service (accent/case-insensitive exact title match) — unit tests for matching, disabled-source exclusion and the import format; `docs/external-references.md` documents the format
- [x] 7.4 Purge flow per source (DM feedback 2026-11-29, mirrors the catalog purge): service preview/confirm (list the source's entries, one-transaction deletion of the accepted ids, report), admin endpoints — service and controller tests for the preview classes, the transactional confirm and the never-touch-other-sources guarantee

## 8. Admin panel tabs

- [x] 8.1 Reorganize AdminPage into tabs — Users, Instance, Calendar, Import catalogs, External references, Tags — with client-side tab navigation on the admin route, admin gating unchanged — component tests for tab rendering, access denial for `dm` accounts and content preservation
- [x] 8.2 Tags tab: inventory view (tag, count, records linking to their pages) + rename and merge actions with confirmation and touched-record report — component tests for the view, the actions and the admin-only gating
- [x] 8.3 External references tab: sources management (create/edit/disable with URL template) and entries management (create with template prefill, edit, delete, bulk JSON import with report) — component tests for the CRUD flows and the import report
- [x] 8.4 Purge section in the External references tab: source picker, preview list with per-entry checkboxes and select-all, confirm + removed-entries report — component tests for the preview, the select-all behavior and the confirm flow

## 9. Search UI

- [x] 9.1 Header search entry in `RootLayout` (i18n labels fr/en) leading to `/search` with the query field focused — component test for entry visibility and navigation
- [x] 9.2 Search results page: results with category label, tags and snippet highlighting via React node splitting (no `dangerouslySetInnerHTML`), type and tag filters wired to the endpoint, navigation to record pages — component tests for rendering, filtering and navigation; empty-query and no-result states
- [x] 9.3 E2E acceptance: save a record containing `École` in a prose field, search `ecole`, assert the record appears — automated where the e2e harness allows, manual checklist otherwise

## 10. Tags UI

- [x] 10.1 Tags section in the record edit form (system section, completion suggestions from the tag inventory, draft rules of the edit session) — component tests for save, normalization display and suggestion behavior
- [x] 10.2 Tag chips on record sheets (hidden when no tags) — component test for both states
- [x] 10.3 Tag filter on the Lore page (combining with category browsing) and on the search results page — component tests for filtered listings

## 11. Source badge and attribution UI

- [x] 11.1 Source badge on catalog sheets (source name; Internal badge for internal records; external badges leading to `/attribution`), none on non-catalog records — component tests for the internal, external and null cases
<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:76ee533e36a7181743eb2c8e610a47d621007d00a5cabf999b40a3175a7cfe6c -->

- [x] 11.2 Imported-record sheet: edit Pitch and Private description only; no tag editing or deletion — component test for the imported vs internal sheet

<!-- /coderabbit-ai-generated:v1 -->
- [x] 11.3 Attribution page at `/attribution` (fixed WotC SRD 5.2 CC-BY-4.0 statement + the instance's external sources with their attribution notes, fr/en labels) linked from the settings screen — component test for reachability and content

## 12. External references UI

- [x] 12.1 Reference badges and the per-sheet read they ride on: badges on record sheets (source-labeled, accent-insensitive title match served by the backend, new-tab links, none when no match) — component tests for the match, the accent case and the empty case
- [x] 12.2 Reference button in the editor toolbar opening the lookup panel (search + source/kind filters, links open in a new tab) — component tests for opening, filtering and the lookup behavior
- [x] 12.3 `$name` reference tokens (DM feedback 2026-11-29): TipTap `$`-trigger suggestion over the DM-wide read (accent-insensitive), token node carrying the entry name (sources may rename; every matching enabled entry renders as a source-labeled link, mirroring the badges), readonly render resolving the URL from the catalogue (marked plain text when unmatched), markdown round-trip corpus entry — component tests for insertion, render and the unavailable-entry case; round-trip test on the corpus
- [x] 12.4 Reference panel insert action: each entry offers open-link and insert-at-caret — component test for the insert action writing the token and never external content

## 13. Gap inventory UI

- [x] 13.1 Lore page link to `/gaps` showing the pending count — component test for the link and count
- [x] 13.2 Inventory page: markers grouped by record with field label and note, type filter, entries navigating to record pages, empty state — component tests for listing, navigation and the empty state
- [x] 13.3 Marker insert button in the prose editor highlight toolbar (DM request 2026-12-04): asks the note first (optional) and lands the complete marker with the caret after it — component tests for the annotated, bare and cancelled prompt and for the caret position, round-trip corpus entry locking the escaped serialization
- [x] 13.4 Header entry to the inventory beside the search entry, showing the pending count (DM feedback 2026-12-04); record saves and deletions invalidate the inventory cache so the count follows the DM's edits — component test for the entry, its count and its zero state; invalidation at each record write site
- [x] 13.5 Gap markers as a badge in the reading view (DM feedback 2026-12-04): file-question icon then the note through a reading-mode-only editor decoration — unit tests for the annotated and bare forms and for the untouched markdown; the header marks the current route on the inventory and account entries and the inventory page leaves the Lore context (component tests)
<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:f2f24b6495e33c4c76750f678418f7bf502b78b73d2779467c0b284f8c165f25 -->

- [x] 13.6 Count refresh hardened (round 5 review, CodeRabbit): one `refreshGapInventory` helper cancels the inventory request in flight then marks the cache stale, started right after every stored write (record save and deletion, campaign edits, catalog import and purge); the header hides the count while a refresh is pending or if it fails — helper and header tests

<!-- /coderabbit-ai-generated:v1 -->
- [x] 13.7 Reading view and inventory agree on the marker (round 5 review): formatting inside the words means no badge, as it means no inventory entry; segment lookups behind a forward-only cursor — decoration tests

## 14. Integration verification

- [x] 14.1 Full suite green: backend tests, web tests, build checks — `pnpm test` and CI green
- [x] 14.2 Phase exit criteria walkthrough on a dev instance: accent-insensitive search (`ecole` → `École`), an Open5e file import populates the catalogs with named-source badges and read-only sheets (preview identifies overwrites, select-all works), tag edit/filter/browse + admin rename/merge, a reference import produces badges on matching sheets, the Reference panel opens from the editor, a `$name` token inserted from the `$` trigger renders as a link and survives a save and reload, inventory lists a marker and clears after the DM edits it
