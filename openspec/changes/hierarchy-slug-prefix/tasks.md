Implementation on one branch, `feat/hierarchy-slug-prefix`, opened as a PR.

## 1. The prefix rule

- [x] 1.1 `packages/schemas/src/entities.ts`: `hierarchyTypes` (`campaign`, `chapter`, `scene`) and `withSlugPrefix(type, slug)`. Verify: `schemas.test.ts` covers a bare slug of each type, an already prefixed slug, the bare type as slug, and a non-hierarchy type left unchanged.

## 2. The service

- [x] 2.1 `app/src/entities/entities.service.ts`: `create` applies `withSlugPrefix` before the insert (the conflict message names the stored slug). Verify: `entities.service.spec.ts` covers the prefixed, the already prefixed and the unprefixed Lore cases, and a duplicate prefixed slug still answers the conflict.

## 3. The migration

- [x] 3.1 `app/drizzle/0018_hierarchy_slug_prefix.sql` (+ journal and snapshot): the renaming loop, the numeric disambiguation, the `mentions` follow-up, the prose rewrite of the mentioning records and of the pending proposals, the search vectors of the rewritten records. Verify: a spec against the test database seeds a campaign, a chapter and a scene with bare slugs (one of them mentioned in another record's prose and in a pending proposal, one colliding with a Lore record's prefixed slug, one already prefixed), runs the migrations and asserts every slug, the mention rows, the prose text, the proposal content and the untouched `updated_at`.
- [x] 3.2 A drift guard asserts the prose key list of the migration equals `proseFieldKeys` (the pattern of `search-era-backfill.spec.ts`).

## 4. The forms

- [x] 4.1 `app-web/src/slug.ts`: `useSlugAutoFill(prefix?)` derives the prefixed slug and compares the typed value against it. Verify: `slug.test.ts` covers the pre-fill, the edited detection and the reset with a prefix.
- [x] 4.2 `app-web/src/pages/CampaignsPage.tsx` passes the `campaign` prefix. Verify: the creation test asserts the posted slug carries the prefix.
- [x] 4.3 `app-web/src/pages/CampaignViewPage.tsx`: the chapter and scene popup renders `SlugTitleFields` with the prefix of the type being created, in place of the hidden input. Verify: a test opens the chapter popup, asserts the visible slug field pre-filled with `chapter-…`, edits it and asserts the posted value; the scene popup behaves the same. UI work goes through the impeccable skills.

## 5. Documentation

- [x] 5.1 `ARCHITECTURE.md` §5 records the prefix rule of the hierarchy slugs and the migration.
