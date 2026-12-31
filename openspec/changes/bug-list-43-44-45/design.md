## Context

Skills are picked from `SRD_SKILLS` (a name and an ability) and the name is what every view prints, where the damage types and conditions of the same block go through `enums.damageTypes.*` / `enums.conditions.*`. The four dropdowns iterate their definition arrays (`creatureTypeValues`, `DAMAGE_TYPES`, `CONDITIONS`, the `place_type` enum, `catalogTemplates`). The prose date node stores `{year, month, day}` with a required year, tokenized by `^\[\[date:(-?\d{1,6})(?:-(\d{1,2}))?(?:-(\d{1,2}))?\]\]`; the two-part shortcut borrows the calendar's current year; the picker refuses an empty year. `recurring-dates-without-year` kept the node dated and its design listed "a date node without a year; changing the canonical form" as non-goals — this change takes them up (DM issue #45).

## Goals / Non-Goals

- Goals: skill labels in both catalogs; alphabetical pick lists where the list has no intrinsic order; a year-less date node reachable from the shortcut and the picker, with a canonical form that cannot collide with a dated one.
- Non-Goals: the other enum selects the issue does not name (gender, political system); year-less dates in the templates' date fields; sorting the *picked* values (chips and sheet lines keep the DM's order); a clickable complete date node.

## Decisions

1. **The year-less canonical form is `[[date:--M-D]]`** (day optional, `--M`): the ISO 8601 reduced-precision form of a date without a year, next to the dated `Y-M-D`. The dated tokenizer's year part `-?\d{1,6}` can never match a leading `--`, so `[[date:-120-07]]` stays the year −120 and the two shapes stay disjoint without a look-ahead. Rejected: `[[date:3-12]]` (already reads as year 3, month 12 — existing records would change meaning); a second token such as `[[date-yearless:…]]` (a second name for one node, two `start` probes); a trailing mark (reads as a suffix on the day).
2. **One node, `year: null`.** The node keeps its three attributes; a year-less node has `year === null` and a month (day optional). `parseDateShortcut` returns `year: number | null`: two positive parts give a year-less month and day, with or without a calendar definition (generic bounds 12 and 31); the year checks (0, six digits) apply only to a dated result. The serializer emits the year-less form when the year is null and a month is set; a node without year or month still serializes to nothing.
3. **The picker's rule is "a year or a month".** An empty year with a month inserts a year-less node; an empty year without a month is refused by a reworded message (`editor.dateNeedsYearOrMonth`) naming both ways out; a typed year keeps its checks (0, fractional). The year field stays pre-filled with the current year: the dated insertion remains the default, the year-less one is the deliberate gesture (#38's touched flag is unchanged).
4. **Reading: own granularity, never clickable.** `DateView` joins day and month name without a year (the dated form minus the year); no calendar link is offered since no year resolves the day.
5. **Skill labels are catalog entries keyed by the stored name.** `SRD_SKILLS` gains a `key` (`acrobatics`, `animalHandling`, `sleightOfHand`…); the views call `t("enums.skills.<key>", { defaultValue: name })`. The stored name does not change, so no record is touched; a name outside the list (the schema accepts any string) displays as stored. The French labels are the published French SRD names of the skills — a translation of an existing label, like the damage types, not mechanics produced by the application (charter rule 6).
6. **Sorting is a render-time comparison on the translated label.** `compareLabels(language)` wraps an `Intl.Collator` (`fr` or `en`, base sensitivity, numeric); a `useLabelCompare()` hook re-reads `i18n.language` so a language change re-sorts. Lists are copied before sorting — the shared arrays and the picked values are never mutated. Rejected: sorting the definition arrays once (would sort by the English key, and stay wrong in French).
7. **Which lists sort.** The Statistics block's Type, the damage-type pick list wherever it is offered (Immunities, Resistances, Vulnerabilities — one list, one order), the Conditions pick list, the Place type and the Import catalogs target. The generic enum select sorts through an explicit set (`place_type` today); size, rarity, alignment and play status keep their order by not being in it.

## Risks / Trade-offs

- **A year-less node is not a day of any year.** It reads as "the 12th of the third month"; the overview cannot point at it and it is not clickable → accepted, it is what the DM asked for (#45).
- **`/month-day` no longer gives the current year.** A DM used to the #37 behaviour now gets a year-less node → the picker still pre-fills the current year, and `/year-month-day` is unchanged; the release note of the PR says it.
- **French labels differ from the SRD English ones an imported record may quote in prose** → the stored name is untouched and remains the key; only the display changes.
- **A language switch re-renders every sorted select** → the compare is memoized on the language, the cost is one sort of at most 18 labels per select.

## Migration Plan

None: no schema, API or database change. No year-less node exists in stored prose, so the new canonical form introduces no ambiguity; dated nodes keep their bytes.

## Open Questions

None.
