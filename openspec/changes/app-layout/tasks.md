## 1. Shell layout

- [x] 1.1 Header container: full width, world name at the left edge, utilities at the right edge, at every size. Verify: a RootLayout test asserts the header's container carries no max-width class.
- [x] 1.2 Body row: content `w-full max-w-[1000px]` centred in the window; the sidebar stays an in-block flex item below 1700 px (the named `wide` breakpoint). Verify: RootLayout tests stay green; a test asserts the main pane's width classes.
- [x] 1.3 Pinned sidebar from 1700 px: `absolute inset-y-0 left-0 w-[280px]` with its right border, the narrow-screen drawer unchanged. Verify: a RootLayout test asserts the pinned classes on the aside at the `wide` breakpoint.
- [x] 1.4 Look at the rendered shell at 1280, 1440 and 1920 px on a lore record page, a campaign record page and a shell page: no overlap, no clipped sidebar entry, the content centred. Verify: screenshots or measured bounding boxes at the three widths, recorded in the PR. Done on a local instance: measured bounding boxes at 1280, 1440, 1700 and 1920 px.

## 2. Login page

- [x] 2.1 `LoginPage`: the world name (or the application name) as the single `h1` under the logo; the "Log in" heading removed; `login.title` removed from `fr.json` and `en.json`. Verify: LoginPage tests cover a named world and a world not yet named; the catalogs parity test is green.
- [x] 2.2 Look at the rendered login page. Verify: the name sits under the logo in the display face, the form unchanged.

## 3. Verification

- [x] 3.1 `npm run test`, `npm run lint`, `npm run typecheck` at the root. Verify: all green locally; the CI run is for the PR.
- [x] 3.2 Revision after review: the sidebar 280 px in both compositions, the content block 1000 px. Verify: the RootLayout tests pin both widths; bounding boxes measured again at 1280, 1440, 1700 and 1920 px.
