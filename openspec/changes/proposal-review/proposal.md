## Why

P5's last deliverable (ROADMAP.md), and the one the mcp-server change deferred by name: a harness now creates proposals and annotations through `/mcp`, but nothing lets the DM see them. `ProposalsService` and `AnnotationsService` expose a creation path only, no REST controller lists or decides anything, and the PWA has no review surface — proposals accumulate invisibly, and P5's exit criterion ("a harness proposes a modification; the DM accepts or rejects it in the PWA") is not met.

In passing, the change syncs the root documents with decisions already recorded: `AGENTS.md` and `PRODUCT.md` still describe a codeless project on pnpm, a content language for the search and a per-record version history.

## What Changes

- **Review page** (`/review`), reachable from the header like the audit and the gap inventory: the proposals awaiting decision and the unresolved annotations, the most recent first, each linking to its record. A history view lists the accepted and rejected proposals and the resolved annotations, with who decided what when.
- **A proposal shown as a change**: for its title, its tags and each field it touches, the record's current value beside the proposed value, under the label the record sheet uses for that field; the justification as plain text; the proposing token and date. An annotation shows its message as plain text, its token and date.
- **Accept**: an explicit act, confirmed before it applies. The content goes through the record's own save path and is validated against the record as it stands — a refusal (the codes a manual save returns) leaves the proposal awaiting decision. The change and the decision commit together.
- **Reject** and **Resolve**: record the decision and the account that took it; the record is untouched; the item is kept in the history. Nothing is decided twice.
- **Header entry with the number of pending items**, on the model of the gap inventory entry: silent when nothing awaits, updated after each decision, refreshed when the window regains focus — proposals arrive from a harness, outside the UI.
- **Review section on every record page**, after the backlinks: the record's pending items with the same information and actions, then its decided ones. A record that carries none shows no section.
- **Session only**: the review endpoints sit behind the session guard and the MCP tool list stays the seven tools — a harness never gets a path to a decision.
- **Decision columns**: `proposals.decided_at`, `proposals.decided_by`, `annotations.resolved_by` (additive migration `0017`). Deleting an account clears the reference and keeps the item.
- **Documentation sync** — the documents lag behind decisions already recorded or behavior already specified; the change brings them back, wording in tasks.md §12:
  - `AGENTS.md` §1 still says "planning phase — no code yet". §4 makes the content language an instance setting (removed by the decision of 2026-11-09) and places the UI language on a "settings screen" that never existed (it is on the account page). §5 names pnpm; the repository runs on npm workspaces. §6 still says "Postgres and MinIO are internal"; a deployment holds no storage service (external-s3-deployment change), which left this sentence to the DM.
  - `PRODUCT.md` §2 counts "21 templates" where `templates/` holds 15 templates and 8 catalogs. §3 promises a free-form markdown body that no template declares; describes the external references as an SRD import where they are deep links; carries the catalog names in French and calls imported records wholly non-editable; states a content language for the search; announces a per-record version history, dropped on 2026-11-21 at the DM's request; omits the asset-anomaly check of the audit; names a "settings screen". §6 lacks the "map source" entry of ARCHITECTURE §11. §3.12 gains the review this change delivers.
  - `ARCHITECTURE.md` §2 names shadcn/ui, never introduced (hand-rolled Tailwind controls since the skeleton). §4 omits the asset-anomaly check. §5 still carries a `body` column, an `entity_versions` table, a trigger-maintained search vector and the trail versions keep — none exists in `schema.ts`. §7 describes a scheduled script importing public datasets into `external_refs`; the import runs from the admin panel on a local file, and `external_refs` holds deep links. §4, §5 and §7 gain the review module, the decision columns and the review endpoints.
  - The `settings` table comment in `app/src/database/schema.ts` still lists `content_language`.
- **Known drift left alone**, for a documentation change of its own or for the DM: `GOVERNANCE.md` (a promised `entity_versions` traceability, the audit's kinds, SRD 5.1 and the destination of public datasets), `PRE-SPEC.md`, `ROADMAP.md` P2, the "settings screen" and endpoint-origin mentions of two main specs, the field-label policy of `AGENTS.md` §4 (see design.md), and the full reconciliation of ARCHITECTURE §5 with `schema.ts`.
- **Out of scope**: editing a proposal before accepting it (the DM edits the record instead); reopening a decided proposal or a resolved annotation; proposals or annotations authored from the PWA; telling a harness the outcome of its proposals, or exposing pending items through MCP tools; acting on several items at once — the DM decides item by item; paging the history; merging into the audit page, which is report-only by specification.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `proposals-and-annotations`: the review — the listing, the page and its header entry, accepting, rejecting, resolving, decisions attributed and reachable from the session only. The two requirements that left the decision "outside this requirement" now point to it.
- `record-editor`: the record sheet's system sections gain the review section.

## Impact

- `app/src/review/` (new) — `ReviewModule`, `ReviewService` (listing, accept, reject, resolve, counts), `ReviewController` (`/api/review`), `RecordReviewController` (`/api/records/:slug/review`), their specs.
- `app/src/entities/entities.service.ts` — `update` splits into a transaction wrapper and the transactional body `applyUpdate(tx, …)` the accept path reuses; no behavior change for the save path.
- `app/src/database/schema.ts`, `app/drizzle/0017_review_decisions.sql`, `app/src/database/review.spec.ts` — the three decision columns and their contract.
- `packages/schemas/src` — review view schemas and four error codes (`proposal_not_found`, `proposal_already_decided`, `annotation_not_found`, `annotation_already_resolved`).
- `app/src/app.module.ts` — `ReviewModule` registered.
- Unchanged by construction: `ProposalsService`, `AnnotationsService`, `McpModule` and the MCP tool list — `McpModule` never imports `ReviewModule`.
- `app-web` — `ReviewPage`, the review cards and the record section (`api/review.ts`, `pages/ReviewPage.tsx`, `components/record-review-section.tsx` and the card components), the `/review` route in `main.tsx`, the header entry and `SHELL_PAGES` in `layout/RootLayout.tsx`, the section mounted by `components/record-sheet.tsx`; i18n fr + en through the impeccable skills. Existing record page tests stub `fetch` by path and gain the review route.
- `ARCHITECTURE.md` §2, §4, §5, §7; `docs/mcp.md` (where the DM reviews); `AGENTS.md` §1, §5; `PRODUCT.md` §2, §3.
