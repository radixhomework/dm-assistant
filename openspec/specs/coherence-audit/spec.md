# coherence-audit Specification

## Purpose

Detects coherence problems in the world and reports them to the DM: dead links, orphan records, template violations and asset anomalies. The audit only flags — every fix is the DM's decision and the DM's edit (charter rule 7); no automatic correction exists.

## Requirements

### Requirement: Dead-link check
The audit SHALL report every stored mention (`mentions` table, parsed from record bodies on save) whose target slug matches no existing record, listing the mentioning record, the field or body location's record, and the dead target slug. A mention created before its target existed and whose target was created since SHALL NOT be reported. The check SHALL be read-only: it never removes the mention or edits the record.

#### Scenario: Mention to a deleted record
- **WHEN** a record's body mentions `@old-keep` and no record with that slug exists
- **THEN** the audit reports a dead link from that record to `old-keep`

#### Scenario: Mention with a live target
- **WHEN** a record's body mentions `@north-tower` and a record with that slug exists
- **THEN** no dead link is reported for that mention

#### Scenario: Fixing is the DM's edit
- **WHEN** the audit reports a dead link to `old-keep`
- **THEN** no endpoint, page or job has corrected the mentioning record — the mention is still stored as written

### Requirement: Orphan-record check
The audit SHALL report every record that no other record points to: no incoming mention (no other record's stored mention targets its slug) and no incoming relationship of any kind. The record's own outgoing mentions and relationships do not affect the verdict. Hierarchy placement counts: a scene whose parent campaign links it through the hierarchy relationships is not an orphan. A record placed in the campaign hierarchy (a scene pointing at its chapter, a chapter at its campaign) is linked: the hierarchy link counts whether it is incoming or outgoing. The check is informational — orphan status is not an error, and the report SHALL present it as a candidate list for the DM to judge.

#### Scenario: Record nothing points to
- **WHEN** a record has no incoming mention and no incoming relationship
- **THEN** the audit lists it as an orphan candidate

#### Scenario: Record mentioned by another
- **WHEN** another record's body mentions the record's slug
- **THEN** the record is not listed as an orphan, even if it has no relationships

#### Scenario: Self-mention does not save a record
- **WHEN** a record mentions its own slug but nothing else does and no relationship points to it
- **THEN** the audit lists it as an orphan candidate

#### Scenario: An outgoing reference is not a placement
- **WHEN** a nation carries a capital reference to a place and nothing points at the nation
- **THEN** the audit lists the nation as an orphan candidate, and does not list its capital

### Requirement: Template-violation check
The audit SHALL validate each record's `fields` against its template's Zod schema and report every violation with the record, the offending field key and the schema's failure reason (unrecognized key, value outside the enum, wrong shape — template fields are all optional per PRE-SPEC §5 rule 6, so a missing field is never a violation). Catalog-sourced records (bound to an external source) whose source-derived fields are stale against the catalog SHALL NOT be auto-corrected — the violation is reported like any other, resolution stays the DM's. A record whose template no longer exists in the application SHALL be reported as a violation of its own (unknown template), with the record's stored type as the only label.

#### Scenario: Unrecognized key
- **WHEN** a record's `fields` carries a key its template does not declare
- **THEN** the audit reports the record and key with an unrecognized-key reason

#### Scenario: Value outside the predefined list
- **WHEN** an enum field holds a value not in the template's predefined list
- **THEN** the audit reports the record and field with an out-of-enum reason

#### Scenario: Valid record is silent
- **WHEN** every field of a record validates against its template
- **THEN** the record appears in no violation report

#### Scenario: Unknown template
- **WHEN** a record's stored type matches no template the application knows
- **THEN** the audit reports the record as an unknown-template violation

#### Scenario: Stored fields are not an object
- **WHEN** a record's stored fields are the JSON value `null` (or any non-object)
- **THEN** the audit reports the record with a wrong-shape reason and no field key, instead of treating it as a valid empty record

### Requirement: Asset-anomaly check
The audit SHALL cross-check the `assets` table against stored S3 objects and report both directions: objects stored in the bucket with no `assets` row, and `assets` rows whose original object or thumbnail is missing from the bucket. The check is read-only: it never deletes an object or a row; the DM acts through the existing asset manager.

#### Scenario: Object without a row
- **WHEN** an object exists in the bucket and no `assets` row references its key
- **THEN** the audit lists the object key as an orphan object

#### Scenario: Row without an object
- **WHEN** an `assets` row's original key or thumbnail key matches no stored object
- **THEN** the audit lists the asset as missing its object (naming which side is absent)

#### Scenario: Consistent asset is silent
- **WHEN** every key of an `assets` row matches stored objects and every object has a row
- **THEN** no anomaly is reported

#### Scenario: An upload racing the check
- **WHEN** an asset's objects are stored and its row commits while the audit is computing the cross-check
- **THEN** the audit reports no anomaly for that asset — a candidate is confirmed against current data before it is reported

#### Scenario: The store fails at confirmation
- **WHEN** the object store cannot answer while the audit confirms a candidate
- **THEN** the asset check is reported as errored, and no absence is inferred from the failure

### Requirement: Audit runs on schedule and on demand
The audit SHALL run automatically on a fixed schedule and on demand through an authenticated endpoint that returns all four checks' results. Every run computes from current stored data (query-time scan, like the gap inventory): there is no cached report that can go stale, and a run triggered right after a save reflects it. Each check's result is independent: a failure computing one check SHALL NOT suppress the others.

#### Scenario: On-demand run after a save
- **WHEN** the DM deletes a record that was mentioned elsewhere and the audit endpoint is called
- **THEN** the response contains the dead link to the deleted record's slug

#### Scenario: Scheduled run needs no trigger
- **WHEN** no one calls the endpoint and the schedule elapses
- **THEN** the audit has run, and the recorded outcome (checks run, counts) is observable in the application logs

#### Scenario: One check failing does not hide the others
- **WHEN** computing the asset cross-check throws (storage unavailable)
- **THEN** the response still carries the dead-link, orphan and template-violation results, and surfaces the failed check as errored

### Requirement: Audit page
The application SHALL offer an audit page listing the four checks' results, each grouped per check with links to the records concerned, and the pending `[TO BE SPECIFIED]` gap count with a link to the existing gap inventory page. A template violation shows its field key as stored, never a translated label (template-derived field names are data, AGENTS.md §4); only the reason is translated. The page is report-only: it offers no fix, resolve or delete action for any finding — the links lead to the records and assets the DM edits. The page is reachable from authenticated navigation and every label exists in both French and English.

#### Scenario: Violation shows the stored field key
- **WHEN** a template violation names the field `place_type`
- **THEN** the page shows `place_type` as stored, with only the reason translated — a template-derived field name is data, not a label

#### Scenario: Findings grouped per check
- **WHEN** the audit has found two dead links, one orphan and no template violation
- **THEN** the page shows the dead-link group with two entries linking to the mentioning records, the orphan group with one entry, and an empty template-violation group

#### Scenario: No fix action
- **WHEN** the DM opens the audit page
- **THEN** no control resolves, corrects or deletes any finding — only navigation to the concerned record or the asset manager

#### Scenario: Asset findings lead to the image manager
- **WHEN** the asset-anomaly check ran
- **THEN** the page offers a link to the image manager beside its description, whether or not it found anything

#### Scenario: Gap count alongside the checks
- **WHEN** the inventory counts five pending markers
- **THEN** the audit page shows that count and links to the gap inventory page
