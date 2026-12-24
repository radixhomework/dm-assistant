## Why

On a screen narrower than 1700 px, a page with a sidebar (the Lore section, a campaign) squeezes the sidebar and the content into one centred 1000 px block: the sidebar keeps a fixed 280 px, the content gets the remaining 720 px, and the window's side margins are left empty. The layout should use the window below 1280 px, and give the pinned layout earlier above it.

## What Changes

- **Fluid split below 1280 px.** From the tablet breakpoint up to 1280 px, a page with a sidebar spans the full width of the window: the sidebar takes 20 % of the width, the content the remaining 80 %. No centred block, no side margins.
- **The pinned layout starts at 1280 px instead of 1700 px.** The sidebar is pinned against the window's left edge, 280 px wide, and the content is a 1000 px column centred in the width the sidebar leaves — on a window narrower than 1560 px it would otherwise run under the sidebar. The 1000 px block with the sidebar inside it no longer exists.
- **Pages without a sidebar are unchanged.** Their content stays a 1000 px column centred in the window at every width.
- **Narrow screens are unchanged.** Below the tablet breakpoint the sidebar stays collapsed behind the shell's toggle.
- **Documentation sync** — `app-web/DESIGN.md` (the reading column rule).
- **Out of scope**: the sidebar's content and density, pages without a sidebar.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `app-shell-navigation`: the "Shell layout" requirement gains the fluid split below 1280 px for pages with a sidebar, and its pinned-sidebar scenario starts at 1280 px instead of 1700 px; the in-block sidebar scenario goes.

## Impact

- `app-web/src/styles.css` — the `wide` custom variant moves from 1700 px to 1280 px.
- `app-web/src/layout/RootLayout.tsx` — the row's 1000 px cap applies to pages without a sidebar only; the `<aside>` is 20 % wide below `wide`; the `<main>` takes the remaining width, and from `wide` is centred in the width the sidebar leaves.
- `app-web/src/layout/RootLayout.test.tsx` — the class assertions of the two layout tests.
- `app-web/DESIGN.md` — the reading column rule.
- Unchanged: the sidebar components, every page, the API.
