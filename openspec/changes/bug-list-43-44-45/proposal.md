## Why

Three defects reported by the DM after the last issue list (#43, #44, #45): the mastered skills of a Statistics block show their stored English name whatever the UI language, where every other SRD list of the block (damage types, conditions, creature type) is translated; four dropdowns list unordered values in definition order, so the DM hunts for a value instead of finding it; and the prose date entry still forces a year — `/month-day` resolves in the calendar's current year and the date picker refuses an emptied year — where the DM wants to write a date that has no year (the day of an annual festival, in any prose field).

## What Changes

- **Skill labels read from the i18n catalogs.** The eighteen SRD skills get a label in both `fr` and `en` catalogs; the add-skill select, the edit rows and the reading sheets display it. The stored name is unchanged.
- **Four unordered dropdowns sort alphabetically** by their displayed label, in the UI language: the Statistics block's Type and Immunities lists, the Place type, and the Import catalogs target catalog. Lists that carry an intrinsic order (size, rarity, alignment, play status) keep it, as do the other enum selects.
- **A prose date can go without a year.** `/month-day` followed by a space inserts a year-less date node (month and day, no year inherited), and the date picker inserts one when the year field is empty and a month is chosen. A year-less node has its own canonical markdown form and round-trips byte-for-byte; it reads at its own granularity and is not clickable. **This reverses two decisions of `recurring-dates-without-year`**: the two-part shortcut no longer borrows the current year, and a date node may now omit its year.
- **Picker refusal message**: with neither a year nor a month, Insert refuses with a message naming both ways out.
- **Out of scope**: sorting the other enum selects the issue does not name (gender, political system); a year-less date in the other templates' date fields (they keep `calendarDateSchema`); making complete date nodes clickable (the calendar spec asks for it, the reading view does not do it today — untouched here).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `template-schemas`: a new requirement — the SRD skill labels are translated and displayed in every view; a new requirement — enum selects without an intrinsic order list their values alphabetically by translated label, the Place type and the Statistics block's Type and Immunities lists included, ordered lists untouched.
- `srd-catalog-import`: a new requirement — the Import catalogs target catalog select lists the catalogs alphabetically by label.
- `world-calendar`: the "Date values" requirement lets a date node omit its year (month required, day optional); the "Calendar date nodes" requirement gives the year-less node its canonical form and reading.
- `record-editor`: the keyboard-insertion scenario of the "Editorial blocks" requirement reads two parts as a year-less month and day; the picker inserts a year-less date on an empty year.

## Impact

- `app-web/src/stats/srd-skills.ts` — a catalog key per skill.
- `app-web/src/i18n/{en,fr}.json` — `enums.skills.*` in both languages, the reworded picker refusal; a label sorter beside `format.ts`.
- `app-web/src/components/record-form-fields.tsx`, `character-sheet.tsx` (the shared `StatisticsBlock`), `place` form (generic enum select), `app-web/src/components/admin/import-catalogs-tab.tsx` — sorted lists, translated labels.
- `app-web/src/editor/date-node.ts` (tokenizer, serializer, input rule), `date-picker.tsx`, `date-view.tsx`, `prose-editor.tsx` (the inserted attrs), the round-trip corpus `date-node.md` gains a year-less fixture.
- Tests: `date-node.test.tsx`, `date-picker.test.tsx`, `date-shortcut.editor.test.tsx`, `toolbar.test.tsx`, the round-trip suite, `record-form-fields.test.tsx`, `character-sheet.test.tsx`, the import tab, `parity.test.ts`.
- `PRODUCT.md` §3.3 (calendar date nodes) and `ARCHITECTURE.md` §3 (the canonical date forms) — routine sync.
- Unchanged: the API, the database, the template schemas of the forms.
