## Context

`RootLayout.tsx` holds one flex row for the sidebar and the `<main>`. Below the `wide` breakpoint (a custom variant in `styles.css`, 1700 px before this change) the row was capped at 1000 px and centred, the `<aside>` was 280 px wide from `md` and the `<main>` was `flex-1`: 720 px of content. From `wide` the `<aside>` is pinned out of the flow and the `<main>` is a centred 1000 px column.

The change gives the range below `wide` a fluid split, and moves `wide` to 1280 px.

## Goals / Non-Goals

- Goals: below 1280 px, a page with a sidebar spans the window, sidebar 20 % / content 80 %; from 1280 px, the pinned layout as it was from 1700 px; pages without a sidebar untouched.
- Non-Goals: the sidebar's content, a narrower reading measure on wide screens.

## Decisions

1. **`wide` moves rather than a new breakpoint appearing.** The custom variant becomes `(width >= 1280px)`. Every `wide:` class keeps its meaning — the pinned sidebar, the lifted cap, the centred content — and the in-block range disappears with no class left over for it. A fixed px value keeps the breakpoint where it is set, whatever the browser's initial font size (why the variant is custom: the comment in `styles.css`).
2. **The row's cap depends on the sidebar.** Without a sidebar the row keeps `max-w-[1000px]` until `wide` lifts it; with a sidebar it carries no cap — it spans the window below `wide`, and `wide:justify-center` centres the content above it.
3. **The percentage lives on the `<aside>`, the `<main>` keeps `flex-1`.** `md:w-[20%]` with `md:shrink-0`, overridden by `wide:w-[280px]`. The `<main>` takes the rest — 80 %; `min-w-0` keeps it shrinkable. The `<aside>` is `border-box`, so its right border is inside the 20 %.

4. **The content is centred in the width the sidebar leaves.** Centred in the window, the 1000 px column starts at 140 px on a 1280 px window: 140 px of it under the pinned sidebar (measured: 140 px at 1280 px, 80 px at 1400 px, nothing from 1560 px = 280 + 1000 + 280). The `<main>` takes `ml: max(280px, (100% - 1000px) / 2)` from `wide`: the sidebar's width below 1560 px, the centring margin above it. From 1700 px the layout is pixel-identical to what it was.

## Risks / Trade-offs

- **A narrow sidebar.** At `md` (768 px) the sidebar is about 154 px wide, against 280 px before the change. Every entry of both sidebars truncates (`truncate`, `min-w-0`), so long titles end in an ellipsis. Looked at on the local stack at 768 px and 1024 px.
- **A wider content pane.** Just below 1280 px the content is about 1020 px instead of 720 px. Pages pad themselves (`px-6`) and the prose keeps its own measure; checked on the Lore page.
- **A tight layout on a 1280 px screen.** Pinned sidebar (280 px) and content (1000 px) fill the window exactly: no side margin, the content touching the right edge (its own `px-6` padding stands). The margins grow with the window from there.

## Migration Plan

None: a style change in the shell, no data and no API.

## Open Questions

None.
