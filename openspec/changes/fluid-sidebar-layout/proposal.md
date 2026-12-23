## Why

On a screen narrower than 1700 px, a page with a sidebar (the Lore section, a campaign) squeezes the sidebar and the content into one centred 1000 px block: the sidebar keeps a fixed 280 px, the content gets the remaining 720 px, and the window's side margins are left empty. The layout should use the window instead: below 1280 px the sidebar and the content span the full width, the sidebar at 20 % and the content at 80 %.

## What Changes

- **Fluid split below 1280 px.** From the tablet breakpoint up to 1280 px, a page with a sidebar spans the full width of the window: the sidebar takes 20 % of the width, the content the remaining 80 %. No centred block, no side margins.
- **From 1280 px, nothing moves.** The sidebar stays 280 px wide inside the centred 1000 px block, and pins against the window's left edge from 1700 px as today.
- **Pages without a sidebar are unchanged.** Their content stays a 1000 px column centred in the window at every width.
- **Narrow screens are unchanged.** Below the tablet breakpoint the sidebar stays collapsed behind the shell's toggle.
- **Documentation sync** — `app-web/DESIGN.md` (the reading column rule).
- **Out of scope**: the sidebar's content and density, the 1700 px breakpoint, pages without a sidebar.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `app-shell-navigation`: the "Shell layout" requirement gains the fluid split below 1280 px for pages with a sidebar; the 1000 px block with a 280 px sidebar now applies from 1280 px instead of from the tablet breakpoint.

## Impact

- `app-web/src/layout/RootLayout.tsx` — the row's 1000 px cap and the sidebar's width depend on the breakpoint; the `<main>` takes the remaining width unchanged.
- `app-web/src/layout/RootLayout.test.tsx` — the class assertions of the two layout tests.
- `app-web/DESIGN.md` — the reading column rule.
- Unchanged: `app-web/src/styles.css` (the `wide` variant), the sidebar components, every page, the API.
