Implementation on one branch, `feat/lore-creation-and-form-fixes`, opened as a PR.

## 1. The campaign edit form (#30)

- [x] 1.1 `app-web/src/pages/CampaignViewPage.tsx`: the edit form loses its `max-w-md`. Verify: a test of `CampaignViewPage.test.tsx` asserts the form carries no width cap. UI work goes through the impeccable skills.

## 2. The label (#31)

- [x] 2.1 `app-web/src/i18n/fr.json` and `en.json`: `fields.public_description` reads "Description". Verify: every sheet test asserting the former label is updated; `parity.test.ts` is green.

## 3. The preselected type (#41)

- [x] 3.1 `app-web/src/main.tsx`: the Lore route's `validateSearch` keeps `type` (optional string). Verify: a router test if one covers the search validation.
- [x] 3.2 `app-web/src/pages/RecordEditPage.tsx`: the creation shortcut navigates with `type` set to the open record's type.
- [x] 3.3 `app-web/src/pages/LorePage.tsx`: the type select starts on `search.type`, the first option otherwise. Verify: `LorePage.create.test.tsx` opens the form with `type=places` and asserts Places selected, then without the parameter and asserts the first type; a record page test asserts the shortcut's navigation carries the open type.
