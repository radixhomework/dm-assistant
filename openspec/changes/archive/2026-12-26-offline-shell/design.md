## Context

See proposal.md for motivation. The frontend is a Vite 8 build: `app-web/index.html` loads the two theme fonts from Google Fonts and three icons from `public/` (favicon 32 px, apple-touch-icon, logo-256). `app/src/shell.ts` serves `app-web/dist` through `express.static`, then returns `index.html` for any GET outside `/api` and `/mcp`. Every route is declared statically in `main.tsx` — the build is one script chunk, no lazy route. Nothing is cached by the application today beyond what the browser's HTTP cache keeps.

Offline, the root guard's bootstrap read (`/api/bootstrap`) fails and the router leads to `/setup`, which shows the not-answering line and a Retry (migrate-at-startup change). That is the offline screen; nothing new is designed here.

## Goals / Non-Goals

**Goals**
- The shell opens with no network, with its fonts.
- No answer from `/api` or `/mcp` is ever served from a cache the application controls.
- A deployment cannot cost a DM an edit in progress.

**Non-Goals**
- A refresh prompt, or any new label: no UI change, so the impeccable skills are not engaged.
- Periodic update checks while the tab stays open.
- Controlling the browser's ordinary HTTP cache (it already keeps the immutable asset responses the gateway sends, `ARCHITECTURE.md` §6 — unchanged by this change).

## Decisions

1. **A generated service worker, precaching the build output.** `vite-plugin-pwa` in `generateSW` mode (Workbox): the manifest, the script, the styles, the page and the icons are precached; a navigation outside `/api` and `/mcp` falls back to the precached `index.html`, the same rule `registerShell` applies. The plugin is off on the Vite dev server (hot reload keeps working). *Alternative: `injectManifest` and a hand-written worker — rejected: the prebuilt strategies cover the whole need, and a hand-written worker is a cache-invalidation bug waiting.*

2. **The fonts are runtime-cached, not self-hosted — and kept by the page on the first visit.** A Workbox rule caches the Google Fonts stylesheet and font files as the page asks for them (opaque, cross-origin responses) and serves them ever after. That rule sees nothing on the first visit: the page requests its stylesheet before any worker controls it. So `app-web/src/pwa/theme-fonts.ts` runs once the worker is active on a page it does not control yet: it reads the stylesheets the theme is linked to (from the document — a file served from the browser's memory cache leaves no resource-timing entry), and puts them, with every font file they declare, into the worker's own cache (`theme-fonts`). The theme inheritance stays exactly as `ARCHITECTURE.md` §3 records it. *Alternative: vendoring the two font families into the build and precaching them — rejected for this change: it rewrites the token line of the theme and enlarges the precache by several hundred kB for no offline gain this does not give. Revisit if the DM wants the instance to stop talking to Google at all. Approved by the DM on 2026-12-26, after review.*

3. **No runtime cache for `/api`.** The worker's navigation fallback and its caches exclude `/api` and `/mcp`: offline, a call fails as a network failure and react-query reports an error — the path every page already takes when the application does not answer. The product decision (2026-12-25): the shell only, no world data in the offline cache.

4. **A new version waits for the tabs to close.** The worker registers with `registerType: "prompt"` and no prompt: a new worker installs in the background, does **not** claim open tabs (no `skipWaiting`, no `clientsClaim`), and activates when the last tab of the previous version goes away — the Workbox default lifecycle. No reload code, no lost edit, no stale-chunk failure in an open tab. The consequence, stated as it is: the version is served at the first start that finds no tab open *after a tab discovered it*. An application closed during the deployment shows the previous version once (that start discovers the new worker, which waits for the tab it just opened), and the new version at the following start. The cost is stated in Risks. *Alternative: `autoUpdate` plus a reload on `controllerchange` — rejected: it reloads a tab that may hold an edit in progress. Alternative: a "new version available" prompt — rejected: a new label and a new surface for a single-user personal tool.*

5. **The entry files are revalidated on every navigation.** `registerShell` serves `sw.js`, the manifest and `index.html` with `Cache-Control: no-cache`: the browser asks for the worker script on each start and learns of a new version; hashed assets keep `express.static`'s default. Without this, a deployment could stay invisible for as long as the browser keeps the worker script fresh (browsers cap this at 24 h — acceptable, but not what a deploy promises).

6. **The icons are derived from the existing logo.** The manifest needs 192 px and 512 px icons plus a maskable variant; `public/` holds a 256 px PNG and the 2 MB source `app-web/assets/logo.png`. They are produced from that source with the theme's background (`#FCFCFA`), the same way the existing sizes were. The raster work goes through the impeccable asset-producer skill (it derives from an approved source without redesigning it).

## Risks / Trade-offs

- [A tablet that never closes the installed app keeps the old shell] → Mitigation: the worker script is revalidated on every navigation and browsers re-check a worker at least every 24 h; the new version still waits for the last tab to close. A DM who wants the new version closes and reopens the app twice when it was closed during the deployment, once when it was open — the documented behaviour. The API is backward compatible with the previous shell for one deploy (additive changes only in a personal tool with a single deployment).
- [Google Fonts is a third party the shell talks to] → Unchanged from today; offline it is not contacted (the cache answers first).
- [The opaque font cache cannot be refreshed selectively] → Workbox caps it and evicts the oldest entries; a font change in the theme is a new URL, so a stale entry is never served for it.
- [The browser's HTTP cache still holds asset responses already viewed] → Out of this change's reach and pre-existing (`ARCHITECTURE.md` §6, immutable cache). Recorded here so "no world data on the device" is not over-read: the *offline cache* holds none.

## Migration Plan

No schema, API or configuration change. Deploy = pull, rebuild, restart; the first load after it installs the worker.

## Open Questions

- None.
