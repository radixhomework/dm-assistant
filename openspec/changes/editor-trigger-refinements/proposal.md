## Why

Two friction points of the prose editor, reported by the DM (#32, #33).

The `@` autocompletion opens only after a space, a punctuation or the line start. French elision puts the trigger right after an apostrophe — `l’@garde`, `d’@aquilon` — and the popup never opens there, although the mention itself is valid at that position: the tokenizer's word-start rule accepts any non-slug character before the `@`, so a mention typed there loads and round-trips fine. The popup is the only thing refusing it (`@tiptap/suggestion` accepts `' '` as the sole prefix by default).

In the editable editor, a reference token reads `$Goblin`, where a record mention reads by its title. The `$` is a typing trigger, not part of the name; the chip's own style already tells the token apart from the prose.

## What Changes

- **`@` opens the autocompletion after a single apostrophe.** Any of the single apostrophes — `'`, `’`, `‘`, `ʼ`, `´` — counts as a word start for the trigger, as a space or a punctuation does. Everything else is unchanged: a trigger glued to a letter or a digit stays text (emails, `1@choice`), and the mention grammar is untouched.
- **No `$` on a reference token in the editing view.** The editable editor and the autocompletion list show the entry's name alone, as the mention shows its title. The reading view is unchanged: a resolved token reads as its name, an unanswered one as its name, a token with no enabled match keeps its `$name` dead mark. The stored markdown keeps `$name`.
- **Out of scope**: the `$` trigger's own prefix rule; the `@` shown on a record mention in the editing view.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `record-editor`: the "Mentions with autocompletion" requirement accepts a single apostrophe before the trigger, and gains its scenario.
- `external-references`: the "Inserted reference tokens" requirement renders the token without its `$` in the editing view, and gains its scenario.

## Impact

- `app-web/src/editor/mention-suggestion.tsx` — `allowedPrefixes` of the suggestion.
- `app-web/src/editor/reference-view.tsx`, `app-web/src/editor/reference-suggestion.tsx` — the token and the list item without the `$` when editing.
- `app-web/src/styles.css` — the comment of the token chip.
- Tests: the mention boundary and suggestion specs, the reference token and suggestion specs.
- Unchanged: the tokenizers, the serializers, the round-trip corpus, the API.
