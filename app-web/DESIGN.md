---
name: DM Assistant
description: A parchment-and-moss working desk for one world's lore — flat, ruled, serif-led.
colors:
  background: "#fcfcfa"
  surface: "#d8d0bd"
  ink: "#1e211c"
  muted: "#76604e"
  primary: "#4d5947"
  accent: "#9a7656"
  radish: "#8a5e61"
  border: "rgba(30, 33, 28, 0.2)"
typography:
  display:
    fontFamily: "Cormorant Garamond, Georgia, serif"
    fontSize: "2.25rem"
    fontWeight: 600
    lineHeight: 1.111
  section-title:
    fontFamily: "Cormorant Garamond, Georgia, serif"
    fontSize: "1.5rem"
    fontWeight: 600
    lineHeight: 1.333
  item-title:
    fontFamily: "Cormorant Garamond, Georgia, serif"
    fontSize: "1.25rem"
    fontWeight: 600
    lineHeight: 1.4
  body:
    fontFamily: "Source Sans 3, Segoe UI, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.7
  label:
    fontFamily: "Source Sans 3, Segoe UI, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.4286
rounded:
  sm: "4px"
  md: "6px"
  lg: "8px"
  full: "9999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
  2xl: "32px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.background}"
    rounded: "{rounded.md}"
    padding: "8px 16px"
  button-primary-hover:
    backgroundColor: "{colors.accent}"
  button-danger:
    backgroundColor: "{colors.radish}"
    textColor: "{colors.background}"
    rounded: "{rounded.md}"
    padding: "8px 16px"
  button-outline:
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "4px 12px"
  button-outline-hover:
    backgroundColor: "{colors.background}"
  input:
    backgroundColor: "{colors.background}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "8px 12px"
  nav-item-active:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.background}"
    rounded: "{rounded.md}"
  count-badge:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.background}"
    rounded: "{rounded.full}"
    padding: "0 6px"
---

<!-- Recorded from the shipped code (styles.css, RootLayout, the shell pages, the review surface). Descriptive names and the North Star are the documenter's reading of the build, not a user-confirmed brand statement; the values are the code's. -->

# Design System: DM Assistant

## Overview

**Creative North Star: "The Ruled Ledger"**

DM Assistant reads like a well-kept manuscript binder: a near-white parchment page, a dark green cloth spine across the top, and content laid out in ruled rows separated by hairlines. Nothing on a page lifts off the paper. Depth comes from one tonal parchment tone (surface) and from single-pixel rules, not from boxes inside boxes or from drop shadows.

The typography carries the character. Cormorant Garamond leads every heading and every record title, at large sizes with a 600 weight; Source Sans 3 does all the work around it — body text, meta lines, controls, tables — at a generous 18px base with 1.7 line-height. The pairing is a reading application for one person's world: long-form, quiet, and denser in text than in chrome.

Color is used sparingly and semantically. Moss green is the one filled color on a page and marks the control that writes. Copper is the header's active state, the focus ring, the count badge and the hover state of a filled button. Radish is refusal, danger and dead links. Everything else is ink, muted ink, or a hairline.

**Key Characteristics:**
- Flat pages: hairline rules separate rows and sections; no card shadows in page content.
- One dark header bar spanning the window; content in a single 1000px reading column.
- Serif display at 600 weight over a humanist sans body at 18px.
- One filled color per screen context (moss green = the action that writes).
- Copper as fill, rule and hover rather than as text.
- 150–200ms color transitions; motion is color and opacity, never movement.

## Colors

A warm low-chroma palette: two paper tones, two ink tones, and three muted accents that each own one meaning.

### Primary
- **Moss Green** (`primary`): the filled button, the pressed segment of a two-state switch, text-selection background, the Resolve action's text, and live mentions/reference tokens inside prose. It marks the control that writes.

### Secondary
- **Patinated Copper** (`accent`): the global focus ring (`:focus-visible`, 2px solid, 2px offset), the active header navigation item, the header count badge, the hover state of every filled button, prose block-quote rules, and the underline on text links in the review surface.

### Tertiary
- **Radish** (`radish`): refusal and danger — the Reject action's text, form and request errors (`role="alert"` lines), the destructive filled button, and dead links (wavy strikethrough).

### Neutral
- **Paper** (`background`, #fcfcfa): the page, the input background, the dialog's close-button hover.
- **Parchment** (`surface`, #d8d0bd): the sidebar, dialogs and popovers, the filter select, and the framed "Actions" block on stat sheets.
- **Ink** (`ink`, #1e211c): all primary text, current values, table rules at full strength on the header border.
- **Muted Ink** (`muted`, #76604e): status lines, meta lines, field labels, category labels, column headers, empty markers (italic).
- **Cloth Green** (#2e332b): the header bar background and the inline date/dice chip text. Declared inline in `RootLayout.tsx` and `styles.css`, not as a theme token.
- **Hairline** (`border`, rgba(30, 33, 28, 0.2)): the 1px rule under the header, between list rows, around inputs and outline buttons, and as table row separators.
- **Gold** (#c4943a): the "develop" typed block's rule and icon in prose, declared inline in `styles.css`.

### Named Rules

**The One Filled Control Rule.** On any decision set, exactly one control is filled in moss green — the one that writes. Refusal and resolve read as colored text on a hairline outline.

**The Ink Text Rule.** Text on paper is ink or muted ink. Copper is a fill, a rule and a hover state; where it must underline a link, the link text stays ink and only the rule is copper.

## Typography

**Display Font:** Cormorant Garamond (with Georgia, serif) — Google Fonts, weights 400–700, used at 600.
**Body Font:** Source Sans 3 (with Segoe UI, sans-serif) — Google Fonts, weights 300–700, used at 400 and 500/600.

**Character:** A high-contrast literary serif for names and titles against a plain, legible sans for everything that is read, typed or decided on. The serif is never set small; the sans is never set large.

### Hierarchy
- **Display** (600, 2.25rem, line-height 1.111): the page title (`h1`) on every shell page.
- **Section title** (600, 1.5rem, line-height 1.333): `h2` on shell pages and the framed prose sections of stat sheets. The header world name uses the same step.
- **Item title** (600, 1.25rem, line-height 1.4): record titles in list rows, dialog titles, header navigation labels, sidebar entries.
- **Body** (400, 1rem, line-height 1.7): prose, status lines, form labels. Justification lines and harness text are capped at `max-w-prose` (65ch).
- **Label / meta** (400, 0.875rem, line-height 1.4286): category labels, dates, column headers, field labels, button text, table content. Counts use tabular numerals.
- **Micro** (600, 0.75rem): the header count badge and stat-sheet abbreviations only.

Base size is 18px, dropping to 17px at or below 700px. All sizes are rem and follow this base.

### Named Rules

**The Serif Leads Rule.** Cormorant opens a page, a section or a row; Source Sans carries everything below it. A serif below 1rem or a sans heading above 1.5rem is off-system.

**The Sentence Case Rule.** Headings, buttons, labels and navigation are sentence case. Uppercase survives only in stat-block abbreviations and micro badges, where the game's own convention calls for it.

## Layout

- **Shell.** A full-window header bar (cloth green, hairline bottom border, `px-6 py-3`) above a single flex row. The app is fixed to the viewport height (`h-dvh`); the content pane scrolls independently with a thin, theme-colored scrollbar.
- **Reading column.** Main content is one 1000px block (`max-w-[1000px]`) with `px-6 py-8` padding. A page without a sidebar keeps that centred block at every width. On a page with a sidebar, two ranges: below the `wide` breakpoint (1280px), from `md` (768px), the sidebar and the content span the full window width, sidebar 20% / content 80%, no side margins; from `wide` the sidebar (280px) pins to the window's left edge and the 1000px column centers.
- **Narrow screens.** Below `md` (768px) the sidebar becomes a fixed drawer over a 40% black backdrop.
- **Page head.** Every shell page opens with a sticky head: the `h1` (and any page-level switch) on `background`, a hairline bottom border, bleeding to the column's padding edges (`-mx-6 px-6 pb-3 pt-5`), `z-10`.
- **Rhythm.** Status line at `mt-6`; sections stacked with `gap-8`; list rows at `py-3` (one-line rows) or `py-4` (multi-line rows), each closed by a hairline `border-b`. Meta text inside a row sits at `mt-2`; action rows at `mt-3`.
- **Meta placement.** Date and source sit right-aligned on the row's title line (`ml-auto`) and wrap below it on narrow screens.
- **Density.** Text-dense, chrome-light: one column, no card grids, no side panels on shell pages.

## Elevation & Depth

Pages are flat. Content is separated by 1px hairlines and by one tonal step (parchment over paper); no shadow appears anywhere in page content. Shadows exist only on surfaces that float above the page: the modal dialog (`shadow-2xl`), the narrow-screen sidebar drawer and the date picker (`shadow-xl`), and the autocomplete suggestion list (`shadow-lg`). Overlay backdrops are 40% black.

### Shadow Vocabulary
- **Dialog** (`box-shadow: 0 25px 50px -12px rgb(0 0 0 / 0.25)` — Tailwind `shadow-2xl`): the modal panel, over a 40% black backdrop.
- **Floating panel** (`box-shadow: 0 20px 25px -5px rgb(0 0 0 / 0.1), 0 8px 10px -6px rgb(0 0 0 / 0.1)` — Tailwind `shadow-xl`): the drawer sidebar and the date-picker popover.
- **Suggestion list** (`box-shadow: 0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1)` — Tailwind `shadow-lg`): inline autocomplete results.

### Named Rules

**The Paper Rule.** Nothing in the document flow casts a shadow. A shadow means the element floats above the page and is dismissed; if it stays, it is a hairline.

## Shapes

Corners are gently rounded and small: 6px (`rounded-md`) on buttons, inputs, navigation items, outline controls and framed blocks — the dominant radius by a wide margin; 8px (`rounded-lg`) on dialogs and popovers; 4px on inline prose chips; fully round only for the header count badge. Borders are always 1px hairlines. Dialogs, popovers and framed blocks are rectangular with a hairline border; list rows have no box at all — a bottom rule is the row.

## Components

### Buttons
- **Shape:** 6px radius, 1px hairline when outlined, none when filled.
- **Primary:** moss green fill, paper text, `px-4 py-2`, 0.875rem sans. Compact in-row variants use `px-3 py-1` or `px-3 py-1.5`.
- **Hover / Focus:** filled buttons turn copper on hover (`hover:bg-accent`); color transition 200ms; disabled at 50% opacity. Focus is the global 2px copper ring with 2px offset.
- **Danger:** radish fill, paper text; hover dims to 90% opacity.
- **Outline:** transparent ground, hairline border, `px-3 py-1`; text color states the intent — ink (neutral), radish (refusal), moss green (resolve); hover fills with paper (`hover:bg-background`) or parchment (`hover:bg-surface`).
- **Text link:** ink or copper text, underlined, offset 2px–3px.

### Text Links
- **Ink links** (review surface): ink text, copper underline rule (`decoration-accent`, offset 2px).
- **Record titles:** Cormorant 600 1.25rem ink, no underline, turns copper on hover.
- **Legacy copper links** (audit, gaps and most other pages): copper text, plain underline. See Drift below.

### Chips
- **Header count badge:** copper pill, paper text, 0.75rem at 600, `px-1.5`, tabular numerals. Shown only when the count is above zero.
- **Inline prose chips** (dates, dice): 4px radius, pale green-gray `#e9ece7` fill, cloth-green 600 text.
- **Gap marker badge:** `#eee9e3` pill, muted ink, with the file-question icon.

### Cards / Containers
- **Corner Style:** 6px (framed blocks) or 8px (dialog).
- **Background:** parchment (`surface`) for the one framed block (the stat sheet's "Actions" section) and for dialogs.
- **Shadow Strategy:** none in flow (see Elevation & Depth).
- **Border:** 1px hairline.
- **Internal Padding:** 16px.

### Inputs / Fields
- **Style:** 1px hairline border, paper background, 6px radius, `px-3 py-2`, ink text. The filter select on the gaps page uses parchment instead.
- **Focus:** the global copper ring. No glow, no border shift.
- **Label pairing:** a flex-column label above the control, 0.875rem, 4px gap.

### Navigation
- **Header:** cloth green bar. World name in Cormorant 600 at the left; section links beside it (Cormorant, 1.25rem, 16px icon + label, `px-3 py-1`, 6px radius); utilities at the right as 20px icons (`p-1.5`). Text is paper at 75% opacity, full paper on hover; the active item is a copper fill with paper text. Transition 200ms color.
- **Mobile:** the section links scroll horizontally in the bar; the sidebar becomes a drawer.

### Ruled List Row (signature)
The recurring unit of every shell page (search, gaps, audit, review). A Cormorant title, a category label in muted sans, right-aligned muted meta; a hairline closes the row. No card, no background, no shadow.

### Review Ledger (signature)
A proposal's change as a two-column table: a muted field label (with the prose toggle in its own row), **Current** in muted ink, **Proposed** in ink, hairline row separators, 0.875rem. Prose values stay collapsed ("Long text, not shown yet", italic muted) until the DM opens them from the row. Below the ledger: the justification (label in 500 ink, text muted, capped at 65ch), the outcome line on decided items, and the actions closing the item at the left. The same rows close a record's reading view in a **Review** section after the backlinks (`record-review-section.tsx`): the record's pending items, then its decided ones under a Cormorant "History" item-title when both groups exist; the record's own title is plain text there, not a link; the section is absent on a record without items.

### Two-state switch
Two adjacent 6px-radius text buttons sharing one group (`aria-pressed`): the pressed one is moss green with paper text; the other is ink text with a parchment hover.

## Do's and Don'ts

### Do:
- **Do** separate rows and sections with the 1px hairline (`border-border`), never with nested boxes.
- **Do** lead every page, section and row with Cormorant at 600; keep everything beneath in Source Sans 3.
- **Do** reserve the moss green fill for the one control that writes; state refusal and resolution as colored text on a hairline outline.
- **Do** use copper for focus, the active navigation state, count badges and filled-button hover.
- **Do** keep body text at 18px / 1.7 and meta text at 0.875rem in muted ink.
- **Do** use the global `:focus-visible` ring as the only focus treatment.
- **Do** transition color and opacity over 200ms, and drop animations under `prefers-reduced-motion`.

### Don't:
- **Don't** put a shadow on anything in the document flow; shadows belong to overlays that are dismissed.
- **Don't** translate, scale or bounce elements on hover — the system moves nothing; it changes color.
- **Don't** set copper text on paper where reading matters: it measures about 4.0:1 against the page; use ink with a copper rule instead.
- **Don't** hard-code hex values in components; the eight theme tokens in `styles.css` are the palette (the header's cloth green and the prose "develop" gold are the two recorded exceptions, pending a token).
- **Don't** add a new surface color, gradient, glow or a second filled color to a page.

## Drift (recorded, not repaired)

These are places where the shipped code disagrees with itself or with `ARCHITECTURE.md` §3. The code is the record; nothing here was changed.

- **Link color.** Audit and gaps pages use copper text links (`text-accent underline`); the review surface uses ink text with a copper underline; record titles are ink with a copper hover. The review treatment is the legible one and is what the Ink Text Rule records; the copper text links are the older instance.
- **Shadows.** `ARCHITECTURE.md` §3 states "flat style — no shadows". The code carries `shadow-2xl` on the dialog, `shadow-xl` on the drawer and date picker, `shadow-lg` on the autocomplete list. Elevation & Depth records the code.
- **Hover motion.** `ARCHITECTURE.md` §3 states "`translateY` hovers". No hover in the build translates; hovers change color only.
- **Easing.** `ARCHITECTURE.md` §3 states "`0.2s ease`"; the build's 89 `transition-colors` instances use Tailwind's default curve `cubic-bezier(0.4, 0, 0.2, 1)` at 200ms. The dialog panel alone uses `cubic-bezier(0.22, 1, 0.36, 1)` at 180ms.
- **Button padding.** Filled buttons appear with `px-4 py-2`, `px-3 py-2`, `px-3 py-1.5`, `px-3 py-1` and icon-only `p-2`; some carry `transition-colors duration-200`, many do not.
- **Radius scale.** `rounded-sm` and bare `rounded` both resolve to 4px; 15 uses of `rounded-lg` against 186 of `rounded-md`.
- **Inline hex.** `RootLayout.tsx` writes the header as `bg-[#2e332b]` / `border-[#1e211c]`; `styles.css` restates the palette as literals in prose and chip rules.

## Not canonized

- **Uppercase section label in the sidebar** (`app-sidebar.tsx`, 0.75rem, 600, `uppercase tracking-wide`): an eyebrow-style heading the craft floor rejects. Recorded here as a defect the build carries, not as a pattern to repeat.
- **Gold (#c4943a) "develop" block rule:** a palette color with no token, tied to the DM's own color mapping for typed blocks. It is content semantics, not a system color.
