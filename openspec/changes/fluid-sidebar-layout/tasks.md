## 1. Layout

- [x] 1.1 `app-web/src/layout/RootLayout.tsx`: the row keeps `max-w-[1000px] wide:max-w-none wide:justify-center` without a sidebar and takes `xl:max-w-[1000px]` instead of the base cap with one; the `<aside>` gets `md:w-[20%]` (it keeps `md:shrink-0`) and `xl:w-[280px]`; the comment above the row states the three ranges. Verify: the built CSS orders `md`, `xl` and `wide` that way. *Built CSS: the sidebar's rules sit under `@media (width>=48rem)`, then `80rem`, then `1700px`.*
- [x] 1.2 `app-web/src/layout/RootLayout.test.tsx`: the sidebar test asserts the 20 % width from `md`, the 280 px from `xl`, and the row's cap from `xl` only; the no-sidebar test (`/account`) asserts the base cap. Verify: `npm run test -w app-web` is green.

## 2. Local stack

- [x] 2.1 On the local stack, a lore record page at 768 px, 1024 px, 1279 px, 1280 px and 1700 px: sidebar 20 % / content 80 % full width below 1280 px, the 1000 px block from 1280 px, the pinned sidebar from 1700 px; the sidebar's entries truncate without overflowing. Verify: observed in the browser, recorded in the PR. *Observed on 2026-12-23 on the dev server over the local stack, `/lore` (the instance holds no record): 768 px → sidebar 154 / content 614; 1024 px → 205 / 819; 1279 px → 256 / 1023, the row at the window's width; 1280 px → 280 / 720 in the centred 1000 px block; 1400 px → the same; 1700 px → the sidebar pinned at 0–280, the content centred at 350–1350. No horizontal overflow at any width; `/account` keeps a centred 1000 px column at 1024 px and 1400 px.*

## 3. Documentation

- [x] 3.1 `app-web/DESIGN.md`: the reading column rule states the fluid split below 1280 px for pages with a sidebar. Verify: the rule matches the code.
- [x] 3.2 `ARCHITECTURE.md`: no structuring decision of §2 changes; nothing to write.

## 4. Verification

- [ ] 4.1 `npm run build && npm run lint && npm run typecheck && npm run test` at the root. Verify: green locally; CI green on the PR. *`app-web` locally green: layout tests 24, lint, typecheck, build. The whole-repository run is left to CI.*
