## Why

P5's first deliverable (ROADMAP.md): the world accumulates coherence debt that the DM cannot see — mentions to records deleted since, records pointing at nothing, fields drifting from their template, assets uploaded but no longer referenced, objects stored in S3 without a row. The audit module already hosts the `[TO BE SPECIFIED]` inventory; the rest of the audit (dead links, orphans, template violations) was parked there deliberately. The application detects and reports only — the DM resolves (charter rule 7).

## What Changes

- **Dead-link detection**: every `@slug` mention whose target record no longer exists (or never existed), read from the `mentions` table — a report-only listing, no automatic correction.
- **Orphan detection**: records that no other record mentions or relates to (incoming mentions + relationships = 0), surfaced as a candidate list for the DM to judge — not a deletion suggestion the app acts on.
- **Template-violation detection**: each record's `fields` validated against its template's Zod schema; violations (missing required field, value outside the enum, wrong shape) listed per record and per field.
- **Orphan-object audit**: S3 objects without an `assets` row, and `assets` rows whose object (or thumbnail) is missing from S3 — detection-only; the DM deletes through the existing asset manager.
- **Scheduled + on-demand**: the audit runs on a schedule (`@nestjs/schedule`) and on demand (an endpoint the audit page calls); results are always computed from current data (query-time scan, like the gap inventory — single-world scale makes it correct).
- **Audit page**: a page listing the four coherence findings (dead links, orphans, template violations, asset anomalies) grouped per check, with links to the records concerned; the existing gap inventory keeps its page, and the audit page shows the pending-gap count alongside the other checks. Report-only: no fix button, no auto-resolve.
- **Out of scope** (later P5 changes): the MCP server and its tools, the proposals/annotations UI.

## Capabilities

### New Capabilities
- `coherence-audit`: the four coherence checks (dead links, orphan records, template violations, asset anomalies), their report-only API and audit page, scheduled and on-demand runs.

### Modified Capabilities
- `gap-inventory`: the audit page surfaces the pending-gap count and links to the inventory; the inventory's detection rules, endpoint and page are unchanged (the audit page composes them — requirement-level addition only if the scenario demands it; otherwise this stays implementation composition and the capability is untouched).

*Decision taken during planning: gap-inventory requirements are NOT modified — the audit page reads the existing inventory endpoint; no behavior of the inventory itself changes. Listed here as reviewed-and-left-empty.*

## Impact

- `app/src/audit` (service, controller, module) — extends the existing module that owns the gap inventory.
- `app/src/schedule` or module-level `@nestjs/schedule` registration — a scheduled audit run (currently absent from the codebase).
- `app/src/assets` — read-side helpers to list stored objects vs. rows (no gateway change).
- `app/src/mentions`, `relationships`, `entities` — read-only queries; no schema migration expected (existing tables suffice).
- `app-web` — new audit page + navigation entry; i18n labels fr + en.
- No MCP surface, no proposals/annotations UI, no write path added anywhere.
