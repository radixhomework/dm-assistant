Implementation on one branch, `feat/editor-trigger-refinements`, opened as a PR.

## 1. The `@` trigger after an apostrophe

- [x] 1.1 `app-web/src/editor/mention-suggestion.tsx`: `allowedPrefixes` lists the space and the five single apostrophes. Verify: `mention-suggestion.test.tsx` types `l’@ga` and `d'@ga` and asserts the popup opens and offers the matching record, while `a@ga` opens nothing; `mention-boundary.test.tsx` keeps `1@choice` as text and asserts `l’@choice` loads as a mention.
- [x] 1.2 `app-web/src/editor/round-trip/corpus/probe/mentions.md` gains an elided mention; the round-trip suite stays byte-for-byte.

## 2. No `$` on a token while editing

- [x] 2.1 `app-web/src/editor/reference-view.tsx`: the editable editor renders the name alone. Verify: `reference-token.test.tsx` asserts the editable chip reads `Goblin`, and the reading cases (resolved link, unanswered name, dead `$name`) are unchanged.
- [x] 2.2 `app-web/src/editor/reference-suggestion.tsx`: the list item shows the name alone. Verify: `reference-suggestion.test.tsx` selects by the bare name.
- [x] 2.3 `app-web/src/styles.css`: the chip comment.
