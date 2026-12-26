Implementation on one branch, `feat/offline-shell`, opened as a PR.

## 1. Build

- [x] 1.1 Add `vite-plugin-pwa` to `app-web` dev dependencies and enable it in `app-web/vite.config.ts`: `registerType: "prompt"`, `devOptions.enabled: false`, the manifest (name, short name, `start_url: "/"`, `display: "standalone"`, background `#FCFCFA`, theme color `#4D5947`, the icons), a `navigateFallback` to `index.html` with `/api` and `/mcp` as the denylist, a runtime cache for the Google Fonts stylesheet and font files (cache-first), and no runtime rule for `/api`. Verify: `npm run build -w app-web` emits `sw.js` and `manifest.webmanifest` in `app-web/dist`, and `npm run dev -w app-web` serves no service worker. *Observed: the build emits both (11 precache entries); the dev server answers `/sw.js` and `/manifest.webmanifest` with the page itself and its HTML registers no worker. Applied as: `navigateFallbackAllowlist` (the plugin's current option) excluding `/api` and `/mcp`; the unused `logo-256.png` left out of the precache; `vite-plugin-pwa` 2.0.0 pinned.*
- [x] 1.2 Register the worker from `app-web/src/main.tsx` (`registerSW({ immediate: true })`, no periodic check, no reload logic) through a `pwa.ts` module. Verify: `npm run lint && npm run typecheck && npm run test -w app-web` are green and no test registers a real worker. *Applied as: no stub needed — no test imports `main.tsx`, so no test loads `pwa.ts`.*
- [x] 1.3 Spec `app-web/src/pwa.output.test.ts`: reads the built manifest — name and icons present (192, 512, maskable), standalone display, start page `/`, the two theme colors, each declared icon at its declared size. Verify: the spec passes against a fresh build.
- [x] 1.4 Same spec, on the build's `sw.js`: the embedded precache inventory contains `index.html`, the script, the styles, the manifest and the icons, and no path under `/api` or `/mcp`; the worker never claims the open clients. Verify: the spec passes against a fresh build (7 tests).

## 2. Icons

- [x] 2.1 Produce `public/icon-192.png`, `public/icon-512.png` and `public/icon-maskable-512.png` from `app-web/assets/logo.png` with the impeccable asset-producer skill, on the theme background. Verify: the files exist at the exact sizes (checked with `sharp` metadata in a spec or a one-off script) and the manifest references them. *Produced by the asset-producer agent: a plain resize of the source flattened onto `#FCFCFA` (61 kB, 395 kB), the maskable one at 85% centred in the safe circle (287 kB); the sizes are asserted by the spec of 1.3.*

## 3. The shell's entry files

- [x] 3.1 `app/src/shell.ts`: `sw.js`, `manifest.webmanifest` and `index.html` are served with `Cache-Control: "no-cache"`; other static files keep the default. Verify: `shell.spec.ts` covers the three headers and a hashed asset's default (8 tests).
- [x] 3.2 `app/src/deployment/cold-start.spec.ts`: the built application serves `/manifest.webmanifest` with a JSON content type and `/sw.js` with a JavaScript content type. Verify: the spec passes against a built `app-web/dist` (6 tests).

## 4. By hand, in a browser

- [x] 4.1 On the local stack: load the application, stop the app container (`docker compose stop app`), reload an application route → the not-answering page with Retry, in the theme's fonts; the cache storage holds no entry under `/api` or `/mcp`; start the app container, press Retry → the application proceeds. Verify: observed, screenshots in the PR. *Observed on 2026-12-26 in the in-app browser: the precache holds 10 entries, all shell files; offline, `/lore` is served from the cache and lands on `/setup` ("The application is not answering", Retry) in Cormorant Garamond and Source Sans 3, a call to `/api/bootstrap` fails as a network failure; once the container is back, Retry leaves for `/login`. The screenshot is in the PR.*
- [x] 4.2 Installation: the browser offers "Install"; the installed app opens standalone from `/`. Verify: observed, recorded in the PR. *Applied as: the install criteria read from the page — secure context, the manifest linked (name, `start_url: "/"`, `display: "standalone"`), the three icons decoding at 192 and 512 px, a service worker controlling the page. The install prompt itself was not clicked: the in-app browser offers no such button.*
- [x] 4.3 Update lifecycle: with a tab open, rebuild the image with a visible change in the shell and restart the container → the tab is not reloaded; close the tab, reopen → the new version shows. Verify: observed, recorded in the PR. *Observed on 2026-12-26: the shell rebuilt with `UI_LOCALE=fr` (a visible change) and redeployed; in the open tab the new worker installed and waited, the page kept its marker and was not reloaded; the tab closed and reopened → the French shell, the precache holding the new script alone. Applied as: a marker in the page rather than an edit in progress (the session had no account signed in on that tab) — a reload is what would lose an edit, and none happened. The same tab, reloaded while it stayed open, kept the old version — the new one arrives when the tabs close.*

## 5. Documentation

- [x] 5.1 `PRODUCT.md` §3.14: the shell works offline, no world data is cached; reading and editing are online. Verify: the sentence no longer says "offline reading".
- [x] 5.2 `ARCHITECTURE.md` §3 PWA line: the service worker (precache of the build, runtime cache of the fonts, no `/api` cache) and "a new version waits for the tabs to close" replace "Offline = shell + asset cache". Verify: the line matches the plugin configuration.
- [x] 5.3 `README.md`: a short "Install and offline" paragraph. Verify: no sentence promises offline reading.

## 6. Verification

- [x] 6.1 `npm run build && npm run lint && npm run typecheck && npm run test` at the root. Verify: green locally and CI green on the PR, CodeQL included. *Locally green on 2026-12-26: build, lint, typecheck; @dm/schemas 103, app 589, app-web 611 passed. CI green on PR #26: `ci`, CodeQL (actions, javascript-typescript), SonarCloud, CodeRabbit.*
