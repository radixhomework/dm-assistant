## Context

`RootLayout` (app-web/src/layout/RootLayout.tsx) wraps the header and the body row in `mx-auto max-w-[1200px]`: the header, the sidebar and the main pane all live inside one centred block. The sidebar shows on the Lore section and on campaign record pages only (`resolveShellContext`, `SHELL_PAGES`), and collapses behind a toggle below `md`. The main pane is a scroll container (`pane-scroll`) whose inner wrapper pads the pages. The world name is already a live query (`["bootstrap"]`) in the layout, and `GET /api/bootstrap` is public.

`LoginPage` shows the logo above an `h1` reading the translated "Log in".

Mode: **Operate** — the layout is precision work in the incumbent world (ARCHITECTURE §3: Cormorant Garamond display, Source Sans 3 body, flat, the RadixHomeWork palette). Nothing visual is replaced; the containers move.

See proposal.md for motivation and scope.

## Goals / Non-Goals

**Goals**
- Use the width of a wide screen: a header that spans the window, a 280 px left navigation against the left edge, a 1000 px content centred in the window.
- No regression on the sizes that work today.

**Non-Goals**
- A sidebar on the shell pages; a resizable or collapsible sidebar; a change to the header's content or order.
- Changing what the sidebar lists (app-shell-navigation's existing requirements are untouched).

## Decisions

1. **The header leaves the content block.** Its container becomes `flex w-full … px-6`: the world name at the left edge, the navigation right after it, the utilities pushed to the right edge (`ml-auto`, already there). The dark bar (`bg-[#2e332b]`) then reads as the frame of the application instead of a floating strip.
2. **One centring rule for the content, at every size.** The body row becomes `relative flex min-h-0 flex-1 justify-center` and the main pane `w-full max-w-[1000px]`: centred in the window on the pages without a sidebar, and — on wide screens — on the pages with one too.
3. **The pinned sidebar is positioned, not a flex item.** Below 1700 px the sidebar stays a flex item inside the 1000 px block (280 px, and the content shares the block: 720 px). From 1700 px (the `wide:` breakpoint), the sidebar becomes `absolute inset-y-0 left-0 w-[280px]` with its right border: it leaves the flow, and the 1000 px content is centred in the whole window. At 1700 px the centred content leaves 350 px each side, so the 280 px sidebar never overlaps it (70 px of air; wider screens give more). *Alternative: a grid `280px | 1fr` with the content centred in the second column — rejected (the content would be centred in the remaining space, 140 px off the window's axis, and the pages without a sidebar would need a different grid).*
4. **280 px for the sidebar, in both compositions** — the DM's revision after seeing the change rendered (originally 220 px pinned and 260 px in-block): wider entries, the same width pinned or in the block so the navigation does not jump when the screen crosses the threshold. The content block goes from 1200 px to 1000 px at the same time.
5. **The threshold is a layout fact, not a device class**: a custom variant `wide` (`@custom-variant wide (@media (width >= 1700px))` in `styles.css`: a fixed threshold, whatever the browser's initial font size, and sorted after the named breakpoints) rather than Tailwind's `2xl` (1536 px), where a pinned 280 px sidebar would leave only 268 px and crowd the content. *Resolved during implementation:* an arbitrary `min-[1700px]` variant is written in px, which Tailwind cannot order against the theme's rem breakpoints — its rules came before `md:` and lost to `md:static` and the `md:` width, so the sidebar never pinned. The custom variant sorts after them. A first fix declared the breakpoint in rem: a media query's `rem` follows the browser's initial font size, so the threshold moved with it and the sidebar could overlap the content.
6. **Login: the instance name is the heading.** The logo, then an `h1` in the display face carrying the world name (the `["bootstrap"]` query, as the header does), the application name before a world exists. The page keeps exactly one `h1`; the "Log in" heading goes and with it the `login.title` key in both catalogs. The form stays left-aligned under it. *Alternative: keep "Log in" and add the name above — rejected (two headings, and the brief asks the label to go).*
7. **No new labels.** The instance name and the application name are already translated data or keys.

## Risks / Trade-offs

- [A wide screen shows the sidebar far from the content it navigates] → Accepted by the brief; the gap is the air of the layout, and at 1700 px it is 70 px. If it reads detached on very wide screens, the content can be centred in the remaining space instead — a one-line change (decision 3's alternative).
- [Pages that assumed the main pane's width] → The main pane keeps its role (`pane-scroll`, the inner `px-6 py-8` wrapper); only its outer width changes, from 720 px in the block to 1000 px on wide screens — wider, never narrower.
- [A 1000 px block leaves the record content 720 px under 1700 px] → The DM's choice; the editor already flows. Verified on the rendered result.

## Migration Plan

Front-end only; no data, no API. Rollback is a revert.

## Open Questions

None blocking.
