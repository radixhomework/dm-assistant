# Design — coherence-audit

## Context

The audit module (`app/src/audit`) already owns the gap inventory: a query-time scan over stored records, GET `/api/gaps`, a report-only page (`GapsPage`). The `mentions` table is maintained on every record save (replace-all in `entities.service`). The `relationships` and `asset_references` tables exist; `storage.service` offers `head()` but no object listing yet. The schemas package exports the template registry (Zod schemas per template). No scheduler runs anywhere today (`@nestjs/schedule` chosen in ARCHITECTURE §2 but not yet wired). The MCP module is a transport stub — untouched here.

See proposal.md for motivation and scope.

## Goals / Non-Goals

**Goals**
- Four read-only checks (dead links, orphan records, template violations, asset anomalies) computed at query time, one authenticated endpoint returning all results, a scheduled run, and an audit page.
- The checks live in the audit service, one method per check, composed by a `runAudit()` that isolates failures per check.

**Non-Goals**
- Any write path: no fix, resolve, delete action — not on the API, not on the page (charter rule 7).
- A persisted audit history/table: query-time scans are always fresh; persistence would only add staleness. If run history is ever wanted, it lands later.
- MCP tools, proposals/annotations UI (next P5 changes).
- Auto-repair of S3 orphans, mention pruning, enum migration — never.

## Decisions

1. **Query-time scan, no persistence** *(same pattern as the gap inventory, decision 12 of search-and-catalogs)*: `GET /api/audit` computes all four checks from current data. Single-world scale (hundreds of records, thousands of assets) keeps each query bounded; a maintained structure is premature. *Alternative: a snapshot table written by the schedule — rejected (staleness, migration, no consumer asking for history).*

2. **One endpoint, per-check isolation**: `GET /api/audit` returns `{ deadLinks, orphans, templateViolations, assetAnomalies, gaps }` where `gaps` is a count reused from the existing inventory scan (not the full listing — the page links to `/gaps`). Each check runs inside its own try/catch; a thrown check returns `{ error: "…" }` for its slot and the others normally (spec: one check failing does not hide the others). Status stays 200; an errored check is data, not a failed request. *Alternative: one endpoint per check — rejected (four round trips for one page, no independence gain since isolation is in-process anyway).*

3. **Dead links read the `mentions` table, not a re-parse of bodies**: the table is the parse-time projection maintained on save, so the check is an anti-join `mentions.target_slug NOT IN (SELECT slug FROM entities)`. Slug uniqueness (`entities.slug UNIQUE`) makes the join exact. Deleted-entity mention rendering (dead-link mark in the editor) already agrees with this definition. *Alternative: re-parsing bodies with the strict regex — rejected (duplicates parse logic, slower, can disagree with the stored projection).*

4. **Orphans = no incoming mention AND no incoming relationship**: two anti-joins, self-mentions excluded (`mentions.entity_id = target row` filtered out). Hierarchy links are child→parent rows (`kind in ('campaign','chapter')` — the only hierarchy kinds, per `HierarchyField`) with real FKs: the check counts a hierarchy relationship in either direction, so a placed scene (outgoing link to its parent) and its parent (incoming link from the child) are both non-orphan. An outgoing ordinary reference (a nation's `capital`, an organization's `headquarters`…) exempts nothing: it says what the record points at, not that anything placed it (CodeRabbit, PR #16 — the first draft reused the single-reference index's kind list). Backlink scanning of prose is out: the mentions table is the backlink projection. *Trade-off: a body with a raw `@slug` the parser dropped (malformed) is invisible to the check — accepted; the parser's strictness is already the product definition of a mention.*

5. **Template violations via the existing Zod registry**: for each record, look up the template by its `type` in the registry and run the schema's `safeParse` over `fields`; the issues map to `{ record, field, reason }` with stable machine codes (`unrecognized_key`, `out_of_enum`, `invalid_shape`) translated client-side like other API errors (PRE-SPEC §1). Unknown `type` → one violation `unknown_template`. The page shows the offending field key as stored: template-derived field names are data (AGENTS.md §4), only the reason is translated (CodeRabbit, PR #16). The stored value is validated as read, with no `?? {}` fallback: a JSON `null` (the column refuses SQL NULL only) is a root-level `invalid_shape` with an empty field key (CodeRabbit, PR #16). Template fields are all optional (PRE-SPEC §5 rule 6), so a missing field is never a violation. No diff against `entity_versions` and no "fields the template no longer knows" heuristic in this change — schema validation only, as ARCHITECTURE §4 states. Catalog-imported records are validated like any record; the audit never rewrites them.

6. **Asset anomalies via a keys listing**: extend `storage.service` with a paginated `listKeys()` (S3 `ListObjectsV2`, cursor over `ContinuationToken`) and diff against `assets.s3_key ∪ assets.thumbnail_key`. The listing streams in batches; the diff set stays in memory (key strings only — small). Assets change while the check runs and no read order covers both directions (an upload stores its objects before its row commits, a deletion drops the row before its objects), so: the rows are read after the listing, then every candidate is confirmed before it is reported. Each candidate key gets a `storage.exists()` lookup (false only on the store's own not-found; an outage throws and the check is reported errored, never read as absence), and the rows claiming any candidate key are read again after those lookups. A missing object is reported only if its row still claims that key and the object is still absent; an object without a row only if it is still stored and still unclaimed. An asset deleted mid-check therefore yields no finding either way. *Alternative: coordinating the scan with asset mutations (a lock) — rejected, a lock for a report-only scan that a confirmation already makes exact enough.* (CodeRabbit, PR #16.) No lifecycle rule, no delete. *Alternative: `head()` per row only catches the row→object direction; object→row needs a listing anyway, so the listing covers both.*

7. **Scheduling**: `@nestjs/schedule` `ScheduleModule` registered in `app.module`, the audit job a `@Cron` on the audit service (daily, fixed time in instance-local terms — config key `settings.audit_cron` is overkill for one world; a code constant first, an instance setting only if the DM asks). The job calls the same `runAudit()` and logs counts per check; no notification channel this change (the DM reads the page). *Alternative: hourly — rejected (nothing consumes runs between page visits; daily suffices and the endpoint is always fresh anyway).*

8. **Audit page**: `AuditPage` under the authenticated shell, one card per check (entries linking to `RecordEditPage`), an errored check rendered as a distinct error state (labelled, not silent), the gap count card linking to `GapsPage`. TanStack Query with a short stale time — but each navigation refetches, honoring "always fresh". i18n keys fr+en committed together. No resolve/delete control exists anywhere on the page (spec scenario).

## Risks / Trade-offs

- [S3 listing cost on large buckets] → paginated `ListObjectsV2` in batches; the cap (`max_upload_mb`, thousands of assets max) keeps listing latency bounded; revisit with a maintained prefix layout only if profiling says so.
- [Orphan list noise] → a DM actively writing may see many candidates; the report is framed as candidates, and the page orders them by title like the gap inventory.
- [Template registry drift vs. stored records after template edits] → violations surface exactly this drift; that is the feature. No auto-migration lands here.
- [Daily cron timezone confusion] → the job logs each run's outcome, making schedule behavior observable (spec scenario); the cron constant lives next to the audit module, documented.

## Migration Plan

No schema migration (existing tables suffice). Deploy adds the cron + endpoint + page; rollback removes them — no data effect. `@nestjs/schedule` is a new dependency of the app.

## Open Questions

None blocking. The cron schedule constant and the audit page's navigation placement follow the existing shell conventions; both are trivially adjustable at apply time.
