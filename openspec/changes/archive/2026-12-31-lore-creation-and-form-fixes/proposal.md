## Why

Three small defects of the PWA, reported by the DM (#30, #31, #41).

The campaign record's edit form is capped at `max-w-md`, so on the campaign page the form occupies less than half of the content block its reading view fills. The field label "Description publique" / "Public description" reads as a visibility setting where the field is simply the description; the private one keeps its qualifier, the public one loses it. And the creation form reached from a record's "new record" button opens on the first type of the list whatever record the DM stands on, although the next record most often shares the open record's type.

## What Changes

- **The campaign edit form spans its content block.** The form takes the width the campaign page's reading view takes, like every other record edit form.
- **"Description publique" becomes "Description".** The `public_description` field label reads "Description" in French and in English; the key and the stored data are unchanged, and the template-derived labels outside the catalogs are untouched.
- **The creation form preselects the open record's type.** The "new record" button of a Lore record leads to the creation form with that record's type selected; opened from the Lore page itself the form keeps the first type of the list.
- **Out of scope**: a type memory across sessions; the creation forms of the campaigns.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `app-shell-navigation`: the "Shell layout" requirement states that a page's edit form spans its content block; the "List pages keep their role" requirement gains the preselection of the creation form's type.

## Impact

- `app-web/src/pages/CampaignViewPage.tsx` — the edit form's width.
- `app-web/src/i18n/fr.json`, `app-web/src/i18n/en.json` — the label; the tests asserting the former one.
- `app-web/src/pages/RecordEditPage.tsx`, `app-web/src/pages/LorePage.tsx`, `app-web/src/main.tsx` — the `type` search parameter of the Lore route.
- Tests: the campaign view page, the record page, the Lore page, the sheets asserting the label.
- Unchanged: the API, the templates, the slug rule.
