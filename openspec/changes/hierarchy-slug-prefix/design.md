## Context

Slugs are derived from the title by `useSlugAutoFill` (PWA) and stored unique on `entities.slug`. Routes are uuid-addressed, relationships are id-keyed, but a mention is the literal `@slug` inside the markdown of a prose field, mirrored in `mentions.target_slug`; a renamed slug therefore leaves every mention of it dead unless the prose follows.

The chapter and scene popup (`CampaignViewPage`) posts a hidden `slug` input; the Lore and campaign forms use `SlugTitleFields`.

## Goals / Non-Goals

- Goals: every campaign, chapter and scene slug starts with its type; the existing ones are migrated with their mentions intact; the chapter and scene popup offers the slug like the other forms.
- Non-Goals: renaming a slug after creation (ruled out by the DM); prefixing other types; a dedicated error code for a missing prefix.

## Decisions

1. **One rule, shared.** `withSlugPrefix(type, slug)` lives in `packages/schemas` next to `slugSchema`: a slug of a hierarchy type that does not already start with `<type>-` becomes `<type>-<slug>`; every other type, and an already prefixed slug, is returned unchanged. The PWA pre-fills through it, the service applies it on `create`. The server normalizes rather than refuses: the invariant holds whatever adapter sends the record, and no new translated refusal is needed. A slug equal to the bare type (`campaign`) is prefixed too (`campaign-campaign`).
2. **The forms show the prefixed slug.** `useSlugAutoFill` takes the prefix; `onSlugChange` compares the typed value against the prefixed derived slug, so the "edited" detection keeps working. The chapter and scene popup renders `SlugTitleFields` in place of the hidden input, the prefix following the type being created.
3. **The migration renames in SQL, in one transaction.** `0018_hierarchy_slug_prefix.sql` loops over the hierarchy records in a `plpgsql` function: a slug already prefixed is skipped; otherwise the candidate `<type>-<slug>` is taken, or `<candidate>-2`, `-3`… while another record holds it (a Lore record may legitimately carry such a slug — the unique index must never fail the startup). The `mentions` rows follow first, then the record.
4. **The prose follows.** Every record whose `fields` text contains `@<old>` gets its prose keys (the list mirrors `proseFieldKeys`, drift-guarded by a test like migration 0012) rewritten with `regexp_replace` on the mention grammar — `@old` preceded by start or a non-slug character and followed by a non-slug character or the end — so an email such as `user@old` is left alone. The `fields` of the pending proposals get the same rewrite, or an accepted proposal would write the dead mention back. The search vectors of the rewritten records are recomputed with the expression of migration 0012.
5. **Slug immutable after creation.** `updateEntitySchema` carries no slug; the edit forms gain none.

## Risks / Trade-offs

- **A slug the DM chose at creation is shown with its prefix.** The prefix is visible in the slug field; that is the point (the DM sees the namespace), and the field stays editable.
- **A collision gets a suffix the DM did not choose.** The migration appends `-2`, `-3`… only where a record already holds the prefixed slug; the alternative is a startup refused by the unique index. The suffixed slug is an identifier, never content.
- **Records rewritten by the migration keep their `updated_at`.** The DM did not edit them; only the mention text changed.

## Migration Plan

Migration 0018 runs at startup, before the application serves, in the transaction of every pending migration. A failure leaves the database as it was and names the migration.

## Open Questions

None.
