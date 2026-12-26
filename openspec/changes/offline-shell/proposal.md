## Why

`PRODUCT.md` §3.14 promises an installable PWA whose shell works offline, and the roadmap makes it P6's first deliverable. Today the frontend is a plain Vite build: no web manifest, no service worker. A tablet that loses the network, or a browser asked to install the application, has nothing — the page does not open at all, where the product was built for consultation anywhere.

## What Changes

- **The application is installable.** The frontend build emits a web manifest (name, icons, standalone display, the theme's colors) and the application process serves it.
- **The shell is served offline.** After one successful visit, the page, its scripts, styles, icons and fonts are served from the browser's cache when the network is gone. The application then displays that it is not answering and offers Retry — the state it already shows when its API does not answer.
- **The offline cache holds no world data.** Nothing under `/api` or `/mcp` is stored by the service worker: records, proposals and asset bytes are fetched from the network or not at all. Reading and editing stay online.
- **A deployed new version never replaces the application under an open tab.** The version a tab discovers is served at the first start that finds no tab open, so an edit in progress is never lost to a reload; an application closed during the deployment shows the previous version once, then the new one.
- **Documentation sync** — `PRODUCT.md` §3.14 says "offline reading (shell + cache)" where `ARCHITECTURE.md` §3 says "shell + asset cache". The DM chose the shell-only reading on 2026-12-25: `PRODUCT.md` is reworded to match (the application is installed, its shell works offline, reading and editing are online). `ARCHITECTURE.md` §3's "asset cache" wording is corrected the same way — the service worker caches no asset.
- **Out of scope**: offline reading of visited records; offline editing; a "new version available" prompt; push notifications; self-hosting the fonts.

## Capabilities

### New Capabilities

- `offline-shell`: the installable PWA — the manifest, the offline shell, the absence of world data in the offline cache, and how a new version takes effect.

### Modified Capabilities

None. The not-answering state is already required of `accounts-and-admin` (the setup page when the application cannot answer); this change reuses it as is.

## Impact

- `app-web/vite.config.ts` — the PWA plugin: the manifest, the service worker generation (precache of the build output, runtime cache of the fonts, navigation fallback to the single page outside `/api` and `/mcp`), disabled on the Vite dev server.
- `app-web/src/main.tsx` — the service worker registration.
- `app-web/index.html` — the manifest link, the theme color.
- `app-web/public/` — the icon sizes a manifest needs (192 and 512 px, plus a maskable variant), derived from the existing logo.
- `app-web/package.json` — `vite-plugin-pwa` as a dev dependency, pinned by the lockfile.
- `app/src/shell.ts` — cache policy of the shell's entry files (the service worker script and the page are revalidated on every navigation).
- `PRODUCT.md` §3.14, `ARCHITECTURE.md` §3, `README.md`.
- Unchanged: the API, the session model, the editor, every label of the not-answering state.
