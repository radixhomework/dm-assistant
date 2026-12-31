## Why

A record's slug is unique across the instance, and a campaign, a chapter or a scene shares the namespace with the Lore records (#28). A campaign and a place both titled "La Chute" derive the same slug, so the second creation is refused with a duplicate-slug conflict the DM cannot tell apart from a genuine duplicate. Prefixing the slugs of the three hierarchy types by their type gives each type its own namespace without asking the DM to think about it.

Separately, the chapter and scene creation popup carries the title and a hidden slug (#29): the slug is derived from the title with no way to adjust it before the record exists, while every other creation form (Lore, campaigns) offers the editable slug pair. Once created, a slug stays immutable (decision of the DM, 2026-12-31).

## What Changes

- **Slugs of hierarchy records carry their type as a prefix.** A campaign's slug starts with `campaign-`, a chapter's with `chapter-`, a scene's with `scene-`. The creation forms pre-fill the slug with its prefix, and the application service guarantees the prefix on every creation whatever adapter sends the record (a slug that lacks it is prefixed, one that already carries it is kept as is).
- **A migration prefixes the existing hierarchy slugs.** Applied at startup like every migration: every campaign, chapter and scene whose slug lacks its prefix is renamed, a collision on a prefixed slug is disambiguated with a numeric suffix, and the mentions of a renamed record follow — the `mentions` table, the `@slug` text inside the prose of the records that mention it, and the fields of the pending proposals.
- **Chapter and scene creation offers the slug.** The popup shows the title and the slug as the other creation forms do: the slug pre-fills from the title, prefix included, and stays editable until the record is created.
- **Slugs stay immutable after creation.** No edit form gains a slug field; the "Slug is immutable" rule is unchanged.
- **Out of scope**: renaming a record's slug after its creation; a prefix for the Lore records and the catalogs; an event type (#40).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `records-hierarchy`: the "Slug pre-computed at creation" requirement gains the type prefix of the three hierarchy types, and a new "Hierarchy slug prefix" requirement states the server-side guarantee, the migration of the existing slugs and the mention follow-up; a new "Chapter and scene creation" requirement states the slug pair in the popup.

## Impact

- `packages/schemas/src/entities.ts` — the slug-prefix rule of the hierarchy types (`withSlugPrefix`), shared by the forms and the service.
- `app/src/entities/entities.service.ts` — `create` applies the prefix.
- `app/drizzle/0018_hierarchy_slug_prefix.sql` (+ journal and snapshot) — the renaming of the existing slugs, the mention follow-up, the search vectors of the rewritten records.
- `app-web/src/slug.ts`, `app-web/src/pages/CampaignsPage.tsx`, `app-web/src/pages/CampaignViewPage.tsx` — the prefixed pre-fill and the slug field of the chapter and scene popup.
- Tests: `packages/schemas` (the prefix rule), `app/src/entities` (the creation guarantee), `app/src/database` (the migration, against a test database), the creation forms of the PWA.
- `ARCHITECTURE.md` §5 — the slug rule.
- Unchanged: the record routes (uuid-addressed), the relationships (id-keyed), the MCP server (a proposal never carries a slug).
