## Context

`RootLayout.tsx` holds one flex row for the sidebar and the `<main>`. Below the `wide` breakpoint (1700 px, a custom variant in `styles.css`) the row is capped at 1000 px and centred, the `<aside>` is 280 px wide from `md` (`md:w-[280px]`, `md:shrink-0`) and the `<main>` is `flex-1`: 720 px of content. Above `wide` the `<aside>` is pinned out of the flow and the `<main>` is a centred 1000 px column.

The change moves the 1000 px block's lower bound from `md` to `xl` (1280 px) for pages with a sidebar, and makes the sidebar a percentage in between. 1280 px is Tailwind's `xl` (80 rem): a named breakpoint, so no new variant and no ordering concern with `md`.

## Goals / Non-Goals

- Goals: below `xl`, a page with a sidebar spans the window, sidebar 20 % / content 80 %; from `xl` and from `wide`, the layout as today; pages without a sidebar untouched.
- Non-Goals: the sidebar's content, the 1700 px breakpoint, a narrower reading measure on wide screens.

## Decisions

1. **The row's cap depends on the sidebar.** Without a sidebar the row keeps `max-w-[1000px]` at every width below `wide`; with a sidebar the cap is `xl:max-w-[1000px]`. Below `md` the row then has no cap, which changes nothing: the window is narrower than the block there, and the sidebar is a fixed drawer.
2. **The percentage lives on the `<aside>`, the `<main>` keeps `flex-1`.** `md:w-[20%]` with `md:shrink-0`, restored to `xl:w-[280px]`. The `<main>` takes the rest — 80 % — as it takes 720 px today; `min-w-0` keeps it shrinkable. The `<aside>` is `border-box`, so its right border is inside the 20 %.
3. **`xl` over a custom variant.** The existing comment in `styles.css` explains why `wide` is a custom variant (an arbitrary px value sorts before the rem-based `md`). `xl` is a named breakpoint in rem: it sorts after `md` by construction, and follows the browser's initial font size like `md` does.
4. **The breakpoints stay what they are.** The 1280 px bound is the DM's choice: between 1280 px and 1700 px the block stays. At the bound the content narrows from 80 % of the window (about 1020 px at 1279 px) to 720 px inside the block. Widening the fluid range to 1700 px is a one-class change if the block is wanted gone.

## Risks / Trade-offs

- **A narrow sidebar.** At `md` (768 px) the sidebar is about 154 px wide, against 280 px today. Every entry of both sidebars truncates (`truncate`, `min-w-0`), so long titles end in an ellipsis; the full title stays in the link text. To be looked at on the local stack at 768 px and 1024 px.
- **A wider content pane.** At 1279 px the content is about 1020 px instead of 720 px. Pages pad themselves (`px-6`) and the prose keeps its own measure; to be checked on a record page.

## Migration Plan

None: a style change in the shell, no data and no API.

## Open Questions

None.
