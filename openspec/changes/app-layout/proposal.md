## Why

The shell locks everything — header, sidebar and content — inside one 1200 px block, which leaves a wide screen half empty and squeezes the record content between two margins. The DM asked for a wider use of the screen: the navigation bar across the full width, the content at 1000 px, and the left navigation pinned against the left edge. The same feedback asks the login page to name the instance under its icon instead of a generic "Log in" heading.

## What Changes

- **Header across the full width**: the world name at the left edge of the window, the utilities at the right edge, at every size.
- **Content at 1000 px**, centred in the window, on the pages without a sidebar.
- **Left navigation 280 px wide**, pinned to the left edge on wide screens, with the 1000 px content centred independently of it. On a screen too narrow to hold both side by side, the sidebar sits inside the 1000 px block, next to the content.
- **Which pages show a sidebar is unchanged**: the Lore section, the campaign record pages, and nothing on the shell pages (Admin, Account, lists, search, inventories, assets, attribution).
- **Login page**: the instance name under the icon, as the page's heading; the "Log in" heading is removed. Before a world exists, the application name stands in.
- **Out of scope**: a collapsible or resizable sidebar, a sidebar on the shell pages, a redesign of the header's content.

## Capabilities

### New Capabilities

None.

### Modified Capabilities
- `app-shell-navigation`: the shell's layout — header width, content width, the sidebar pinned on wide screens with the fallback below.
- `accounts-and-admin`: the login page's heading.

## Impact

- `app-web/src/layout/RootLayout.tsx` — the header, the sidebar and the main pane containers.
- `app-web/src/pages/LoginPage.tsx` — the instance name as heading.
- `app-web/src/i18n/{fr,en}.json` — `login.title` is no longer used by the page (removed with its counterpart); no new label.
- `app-web/src/layout/RootLayout.test.tsx`, `LoginPage.test.tsx` — the assertions on the heading and the containers.
- No backend change; `GET /api/bootstrap` already exposes the world name without a session.
