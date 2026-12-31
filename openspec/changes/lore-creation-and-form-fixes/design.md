## Context

`CampaignViewPage` renders its edit form with `max-w-md`, a class no other edit form carries (`RecordEditView` spans the content). The `fields.public_description` label lives in the two i18n catalogs and a dozen sheet tests assert its English text. The "new record" button of `RecordReadView` navigates to `/lore?new=true`; the Lore route validates `new` alone, and the type select has no controlled value.

## Goals / Non-Goals

- Goals: the three fixes, each minimal.
- Non-Goals: remembering the last created type; a preselection for catalog records outside the Lore section.

## Decisions

1. **The width comes from the block.** The `max-w-md` class is removed; the form is a flex column of the page's width, as `RecordEditView` is.
2. **The label changes in the catalogs only.** `fields.public_description` reads "Description" in both languages. The key stays (it names the data), the templates' own English labels stay (template-derived, verbatim per `AGENTS.md` §4), and `private_description` keeps "Private description" / "Description privée" so the two stay tellable apart.
3. **The type travels in the URL.** The button navigates to `/lore?new=true&type=<the open record's type>`; the route's `validateSearch` keeps `type` as an optional string, and the Lore page gives the select `defaultValue={search.type}` — the first option (the first world template) when the parameter is absent. A catalog type preselects the same way, in its group. Uncontrolled on purpose: the DM changes it freely, the URL only sets the starting point.

## Risks / Trade-offs

- **A `type` the form does not list.** An unknown or removed template in the URL selects nothing; the browser falls back to the first option. Harmless.

## Migration Plan

None: no data and no API change.

## Open Questions

None.
