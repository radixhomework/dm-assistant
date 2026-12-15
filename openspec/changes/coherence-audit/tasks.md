# Tasks — coherence-audit

## 1. Backend — checks in the audit service

- [x] 1.1 Dead-link check: anti-join `mentions.target_slug` against `entities.slug` in `AuditService.deadLinks()`; unit test covers dead target, live target, and read-only behavior (no write call). Verify: `pnpm test app/src/audit` green.
- [x] 1.2 Orphan check: records with no incoming mention (self-mentions excluded) and no incoming relationship of any kind; unit tests cover mentioned record, self-only mention, hierarchy-placed scene, and fully unlinked record. Verify: unit tests green.
- [x] 1.3 Template-violation check: per-record `safeParse` of `fields` against the registry schema, stable reason codes (`unrecognized_key`, `out_of_enum`, `invalid_shape` — template fields are all optional, PRE-SPEC §5 rule 6), unknown type → `unknown_template`; unit tests cover each reason, a valid record, and an unknown type. Verify: unit tests green.
- [x] 1.4 Asset-anomaly check: add paginated `listKeys()` to `storage.service` (ListObjectsV2, `ContinuationToken` cursor); diff stored keys ∪ thumbnail keys against rows; unit/integration test covers object-without-row, row-without-object (original and thumbnail separately), consistent asset. Verify: tests green.
- [x] 1.5 Compose `runAudit()` with per-check isolation: each check in its own try/catch, errored check returns `{ error }` slot, `gaps` slot reuses the inventory scan for the count only; unit test verifies a thrown check leaves the others intact. Verify: unit tests green.

## 2. Backend — endpoint and schedule

- [x] 2.1 `GET /api/audit` on `AuditController` (session-guarded like `/api/gaps`), returning all five slots; controller test covers the composed response shape and an errored-check slot. Verify: controller tests green.
- [x] 2.2 Add `@nestjs/schedule` dependency, register `ScheduleModule` in `app.module`, add the daily `@Cron` job on the audit service calling `runAudit()` and logging per-check counts; test verifies the job method logs counts (mock the service). Verify: `pnpm test` green, cron constant documented next to the module.
- [x] 2.3 Verify no write path exists in the audit surface: grep-level review + a test asserting the audit controller exposes only GET. Verify: test green.

## 3. Frontend — audit page

- [x] 3.1 `AuditPage`: one card per check (dead links, orphans, template violations, asset anomalies), entries linking to the record edit page, empty groups rendered, errored check rendered as a distinct labelled error state; TanStack Query refetch on navigation. Verify: component tests green (findings grouped, error state, empty group).
- [x] 3.2 Gap-count card: pending `[TO BE SPECIFIED]` count from the audit response linking to `GapsPage`. Verify: component test green.
- [x] 3.3 Navigation entry in the authenticated shell + route; assert the page offers no fix/resolve/delete control (component test). Verify: tests green.
- [x] 3.4 i18n: every new label in fr + en catalogs committed together; no hard-coded string. Verify: grep for the new keys shows both catalog entries; app boots in both locales.

## 4. Verification

- [ ] 4.1 Round-trip the specs: exercise each spec scenario against the running dev stack (seed a dead mention, an orphan, a violating record, an S3 orphan via direct MinIO put; delete a mentioned record then call the endpoint). Verify: manual checklist walked through, all scenarios observed.
- [x] 4.2 Full suite + lint + typecheck: `pnpm test`, `pnpm lint`, `pnpm typecheck`. Verify: all green; CI green on the PR.
