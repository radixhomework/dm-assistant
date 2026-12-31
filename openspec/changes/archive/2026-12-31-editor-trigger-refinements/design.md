## Context

`RecordMention` and `ReferenceToken` both derive from `@tiptap/extension-mention`; each carries a `suggestion` configuration. The plugin's `findSuggestionMatch` accepts a trigger only when the character before it is the start of the text or one of `allowedPrefixes` (`[" "]` by default). The markdown tokenizer of each node applies its own word-start rule at load.

`ReferenceTokenView` renders `${name}` in the editable editor, and `RefList` renders `${item.name}` in its items.

## Goals / Non-Goals

- Goals: the `@` popup opens after an elision; no `$` on a reference token while editing.
- Non-Goals: changing either trigger's grammar; the `@` of a record mention in the editing view (the DM did not ask).

## Decisions

1. **The popup follows the tokenizer.** `mentionSuggestion.allowedPrefixes` becomes `[" ", "'", "’", "‘", "ʼ", "´"]`. The list is the single-quote family a keyboard or a autocorrect produces (ASCII, typographic right and left, modifier letter, acute accent). The tokenizer already accepts any non-slug character there, so nothing else moves: a mention inserted after an apostrophe serializes `l’@slug` and loads back the same.
2. **The `$` is dropped where the token is edited.** `ReferenceTokenView` renders `name` in the editable editor; the chip keeps the `reference-token` class, so the token stays told apart from the prose by its weight and colour. `RefList` shows `item.name` for the same reason. The reading view and the dead mark are untouched, and so is the stored markdown.
3. **A record mention keeps its `@` while editing.** `MentionView` prefixes `@` in the editable editor and on a dead link; the DM's wording covers the reference token, and the mention is left as it is. Flagged in the change for a later decision.

## Risks / Trade-offs

- **A token and a name look alike while editing.** Without its `$`, a token whose name is a plain word is told apart by its style only (moss green, semibold). The same holds for a record mention, whose title is plain prose.
- **An elided mention is followed by a space.** The suggestion command inserts the mention and a space; `l’@garde dit` reads naturally once the DM types on.

## Migration Plan

None: no data and no API change.

## Open Questions

None.
