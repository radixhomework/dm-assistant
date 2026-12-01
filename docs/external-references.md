# External references

The deep-link catalogue: a local registry of links to external
reference sites (aidedd.org, 5e.tools, …) surfaced as badges on record
sheets and reachable through the editor's Reference channel. The
catalogue stores **links only** — no content is ever copied from the
external sites (GOVERNANCE §4). Importing entries is an **explicit
human action** run by an administrator from the admin panel's *External
references* tab — it is never scheduled and never triggered by the AI
(charter rule 6).

The registry is independent from the provenance sources of the catalog
import (`docs/srd-import.md`): a deep-link site is not an import
provenance, the two lifecycles stay separate.

## 1. Sources

An administrator registers reference sources, each carrying:

- a **name** — unique, shown as the badge label and in the Reference
  channel;
- an optional **URL template** — an absolute `http(s)` URL containing
  the `{name}` placeholder, used to prefill the URL field when adding
  entries manually. Example:
  `https://aidedd.org/dnd/monstres.php?cle={name}`. The substitution is
  verbatim — adjust the prefilled URL to the site's exact slug.
- an **enabled flag** — disabling a source hides its entries from the
  catalogue, the Reference channel and the record badges, without
  deleting them; re-enabling restores them.

Sources are not deletable (entries reference them). Importing into a
disabled source is allowed — to stage an import — but its entries then
stay out of every list, the admin list included; the picker and the
import report say so.

## 2. Entries

An entry carries a **source**, a **kind**, a **name** and the deep-link
**URL**:

- **kind** — a free value normalized like the record tags (trimmed,
  lowercased, internal whitespace collapsed): `monster`, `spell`,
  `item`, `lieu`… The catalogue is meant for game-element lookups
  alongside DM-authored lore; kinds stay DM-chosen free values, not a
  fixed enum.
- **name** — stored verbatim (trimmed); badges match it against record
  titles **case-insensitively and accent-insensitively** ("Epee courte"
  matches the record "Épée courte"). The match is exact — no substring
  or stemming — and only among entries of enabled sources; a record
  whose title matches nothing simply displays no badge section.
- **url** — an absolute `http(s)` URL, opened in a new tab
  (`noopener`) from the badges and the Reference channel.

Every listing groups entries **by source, then by kind,
alphabetically**.

## 3. Bulk import format

The *External references* tab imports a **JSON file** targeted at one
chosen source. The file is a **bare array** of entries:

```json
[
  { "kind": "monster", "name": "Goblin", "url": "https://5e.tools/bestiary.html#5e-goblin" },
  { "kind": "spell",   "name": "Fireball", "url": "https://5e.tools/spells.html#fireball" }
]
```

Rules (same spirit as the catalog import):

- elements are validated one by one — an invalid element (missing
  field, non-http URL, empty kind) is **skipped and reported**, it
  never blocks the run;
- an entry whose (kind, name) already exists under the target source
  is **updated** (the imported URL replaces the stored one);
- the other elements are **created**;
- **nothing is deleted** — an entry absent from the file stays;
- the run reports each creation, update and skip;
- a file carrying the same (kind, name) twice keeps the **last** URL,
  like a sequential write would.

Re-running the same file is idempotent: every element lands on its
existing (source, kind, name) row and updates its URL.

## 4. Purge (per source)

The *External references* tab removes a source's entries in bulk,
mirroring the imported-catalog purge: pick the source, **preview** its
entries (checked by default, uncheck individually or use select-all),
**confirm** — one statement deletes the accepted entries, and the
report lists what was actually removed (kind and name). Sources
themselves are not deletable. Disabling a source hides its entries
from the catalogue, the Reference channel and the record badges, but
keeps them: they stay listed here and remain purgeable — the purge is
the sanctioned way to clear an import's data.

## 5. Inserted references (`$name`)

Prose fields accept **reference tokens** written `$name`, mirroring the
`@slug` mention for record links. Two insertion paths: type `$` in a
prose field and pick an entry from the autocompletion (accent-insensitive
name fragments), or use the *Insert* action of the editor's Reference
panel. The token carries the entry's name and resolves the deep URL at
render time from the catalogue — entries of disabled sources never
resolve, and an unmatched token (deleted or renamed entry) renders as
plain marked text, never a dead URL. In reading view the token shows
the bare entry name, as mentions drop `@`; when several sources share a
name, each link carries its source label. Nothing happens on hover.
The application links, it never copies external content (GOVERNANCE §4).

Serialization keeps two forms. A name goes bare — `$Goblin` — only when
it is a letter followed by letters, digits and dashes; every other name
takes the quoted form: `$"Épée courte"`, `$"3d6"`, `$"Sac +1 (réserve)"`.
Sentence punctuation never enters a token (`$Goblin.` keeps the name
`Goblin`), and inside the quoted form a backslash escapes the next
character (`\"`, `\\`), so every catalogue name reads back unchanged
after saving. Pressing Backspace on a token turns it back into a `$`
trigger, reopening the reference autocompletion.
A token is also kept apart from a word written against it — the
editor inserts the space itself — so a name never absorbs its
neighbours across a save.
A dollar followed directly by a word is only ever a reference when it
comes from the autocompletion or the panel. Typed as plain text — a
price in dollars followed by a word, a variable name — and saved, it
is kept literal (`\$Goblin` in the stored markdown) and
reopens as the same text.
