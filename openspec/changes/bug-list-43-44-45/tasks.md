Implementation on one branch, `fix/issue-list-43-44-45`, opened as a PR.

## 1. Skill labels (#43)

- [x] 1.1 `app-web/src/stats/srd-skills.ts`: a catalog `key` per skill; `enums.skills.*` in `fr.json` and `en.json`. Verify: `parity.test.ts` is green and the eighteen keys exist in both catalogs.
- [x] 1.2 `app-web/src/components/record-form-fields.tsx` (add-skill select, row label, modifier aria-label) and `character-sheet.tsx` (`StatisticsBlock`) display the translated label with the stored name as fallback. Verify: `record-form-fields.test.tsx` and `character-sheet.test.tsx` assert the French label in `fr`, the English one in `en`, and the stored `name` on save.

## 2. Sorted dropdowns (#44)

- [x] 2.1 `app-web/src/i18n/sort.ts`: `compareLabels(language)` and `useLabelCompare()`. Verify: a unit test sorts accented French labels (`Élémentaire` after `Dragon`) and re-sorts on a language change.
- [x] 2.2 `record-form-fields.tsx`: the Type select, the damage-type and condition pick lists of Immunities, Resistances and Vulnerabilities, and the generic enum select for `place_type` sort through the hook; size, rarity, alignment and play status keep their order; the picked values are untouched. Verify: tests assert the option order in `fr` and `en` for each sorted list and the unchanged order of Size.
- [x] 2.3 `app-web/src/components/admin/import-catalogs-tab.tsx`: the target catalog select sorts by label. Verify: `import-catalogs-tab.test.tsx` asserts the alphabetical order of the options.

## 3. Year-less date nodes (#45)

- [x] 3.1 `app-web/src/editor/date-node.ts`: `parseDateShortcut` returns a year-less month and day for two positive parts (with or without a definition); the year-less tokenizer; the serializer emits `[[date:--M-D]]` / `[[date:--M]]`. Verify: `date-node.test.tsx` covers `/3-12` and `/12-05` without a year, `/3-12` without a definition, the dated forms unchanged, `/-5-12` still the year −5, and the markdown round-trip of `[[date:--03-12]]`, `[[date:--07]]` and `[[date:-120-07]]`.
- [x] 3.2 `app-web/src/editor/round-trip/corpus/date-node.md`: a year-less fixture. Verify: the round-trip suite stays byte-for-byte.
- [x] 3.3 `app-web/src/editor/date-picker.tsx`, `prose-editor.tsx`, `date-view.tsx`: a year or a month inserts; the refusal message `editor.dateNeedsYearOrMonth` in both catalogs replaces `editor.dateNeedsYear`; the inserted attrs carry `year: null`; the view shows day and month without a year. Verify: `date-picker.test.tsx` covers the year-less insertion with a day, with a month alone, the refusal with neither, and the dated insertions; `date-shortcut.editor.test.tsx` follows the mounted editor with the new reading; `toolbar.test.tsx` and the parity test are green.

## 4. Documentation

- [x] 4.1 `PRODUCT.md` §3.3 (a date node may omit its year) and `ARCHITECTURE.md` §3 editor bullet (the two canonical date forms, the sorted pick lists rule, the skill labels in the catalogs). Verify: both documents match the implemented behaviour.

## 5. Integration checks

- [x] 5.1 From WSL: `npm run typecheck`, `npm run lint`, `npm run test`, `npm run build` are green.

## Workflow follow-up

- Sync the delta specs and archive the change once the PR is reviewed and the documentation matches.
