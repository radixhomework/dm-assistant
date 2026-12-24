## 1. Layout

- [x] 1.1 `app-web/src/styles.css`: the `wide` custom variant moves from 1700 px to 1280 px. Verify: the built CSS holds `@media (width>=1280px)` and no `1700px`.
- [x] 1.2 `app-web/src/layout/RootLayout.tsx`: the row keeps `max-w-[1000px] wide:max-w-none wide:justify-center` without a sidebar and carries no cap with one; the `<aside>` is `md:w-[20%]` (it keeps `md:shrink-0`) until `wide:w-[280px]`; the `<main>` keeps `flex-1` and, on a page with a sidebar, takes from `wide` a left margin of `max(280px, (100% - 1000px) / 2)` so it never runs under the pinned sidebar. Verify: the built CSS holds the margin rule; `npm run test -w app-web` is green.
- [x] 1.3 `app-web/src/layout/RootLayout.test.tsx`: the sidebar test asserts the 20 % width, the pinned classes, the uncapped row and the `wide` margin; the no-sidebar test (`/account`) asserts the base cap and no margin. Verify: `npm run test -w app-web` is green.

## 2. Local stack

- [x] 2.1 On the local stack, `/lore` at 768 px, 1024 px, 1279 px, 1280 px, 1400 px, 1560 px and 1700 px: sidebar 20 % / content 80 % full width below 1280 px, the pinned sidebar with a content that never runs under it from 1280 px; the sidebar's entries truncate without overflowing. Verify: observed in the browser, recorded in the PR. *Observed on 2026-12-24 on the dev server over the local stack (the instance holds no record): 768 px → sidebar 154 / content 614; 1024 px → 205 / 819; 1279 px → 256 / 1023, the row at the window's width; 1280 px → sidebar 0–280, content 280–1280; 1400 px → the same; 1560 px → the same; 1700 px → content 350–1350; 1920 px → 460–1460. No overlap and no horizontal overflow at any width. Before the margin was added, the content ran 140 px under the sidebar at 1280 px and 80 px at 1400 px. `/account` keeps a centred 1000 px column: 140 px at 1280 px, 200 px at 1400 px, 350 px at 1700 px.*

## 3. Documentation

- [x] 3.1 `app-web/DESIGN.md`: the reading column rule states the fluid split below 1280 px and the pinned sidebar from it. Verify: the rule matches the code.
- [x] 3.2 `ARCHITECTURE.md`: no structuring decision of §2 changes; nothing to write.

## 4. Verification

- [x] 4.1 `npm run build && npm run lint && npm run typecheck && npm run test` at the root. Verify: green locally; CI green on the PR. *`app-web` locally green: layout tests 24, lint, typecheck, build. The whole-repository run was left to CI; the PR (#24) is merged.*
