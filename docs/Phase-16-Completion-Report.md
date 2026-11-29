# Phase 16 Completion Report

**Status: approved by the owner, 2026-11-29. Committed in `a14940b`; GitHub Actions passed.**

## Summary

Every screen now has one designed look: a top bar, a collapsible space sidebar with the page tree on every space and page screen, and a page screen with breadcrumbs, a byline and an action bar (Edit, Create, Share, Watch, favorite, Export and a More menu). The look is original: the Scribehall name mark, a deep teal palette on warm grays, `lucide-react` icons and our own wording (C1). Each person chooses Light, Dark or Same as device, kept on their account (D2). Every screen passes axe's WCAG 2.2 A and AA rules in both modes, and the keyboard and a phone-sized screen are tested (D10, D12, D19). C1, C2 and D1 to D22 were built as approved, apart from the differences below. The owner approved the palette and layout from sample screens at the D3 checkpoint on 2026-11-29.

## Environment

Node 26.13.0, PostgreSQL 17 (`postgres:17-alpine`), Windows 11, Chromium. New packages: `lucide-react` 1.84.0 (ISC, no dependencies) and, for tests only, `@axe-core/playwright` 4.14.1 (MPL-2.0). Its `axe-core` 4.14.1 (MPL-2.0) was already installed through `eslint-plugin-jsx-a11y`.

## Policies

- **Tokens (D1, D3).** `src/app/globals.css` holds 22 semantic colors (surfaces, text, lines, accent, focus, success, warning, danger, info) and the 16 colors authors choose in content, each as `light-dark(light, dark)`. Tailwind's own palette is switched off, so a screen can only use the tokens. The page styles moved to `src/app/content.css`.
- **Modes (D2, D17).** `users.appearance` is `system`, `light` or `dark`, `system` by default, changed only by the person, not audited. The root layout writes it on `<html data-theme>` on the server, and CSS `color-scheme` follows the device for `system`. No script runs before the page draws. Signed-out screens follow the device.
- **Fonts and icons (D4, D5, D6).** System font stacks, nothing downloaded. Icons are decorative beside text, or icon buttons with an accessible name. The name mark is an original open-book glyph, also the tab icon (`public/icon.svg`).
- **Layout (D7, D8, D9).** `components/signed-in-page.tsx` draws the top bar and, for space and page screens, the sidebar (`space-sidebar.tsx`, `sidebar-frame.tsx`, `page-tree.tsx`). The tree opens the way to the current page, or the top level on the space home. The sidebar can be hidden on desktop, remembered in a cookie, and is a drawer below 1024 px. Administration, account, SBUs and sign out moved from the home screen into the person menu. Every action keeps the condition it had before; only where it shows changed.
- **Sidebar access (C2).** The sidebar's query is `getSpaceSidebar` in `modules/pages/space-sidebar.ts`: the space and `getTree`, the same filtered tree as the space home. Screens that belong to a space load it only if the person may view the space, and leave it out otherwise, so it never turns a screen someone may open into "Not found".
- **Menus (D11).** A shared disclosure (`components/menu.tsx`): Escape and a click or focus outside close it, focus returns to its button.
- **Dates (D13).** `components/dates.tsx`: "29 Nov 2026", and "29 Nov 2026, 14:05 UTC" where a time shows, in `<time>`.
- **Content in dark mode (D14).** Panels, status labels, content colors, highlights, cells, code, comparison marks and comment marks all have dark values. The live editing colors are 16 new mid-tones that reach 3:1 on both backgrounds, with black or white initials, whichever reaches 4.5:1. Mermaid draws with its `dark` theme in dark mode and redraws when the mode changes; `theme` and `themeVariables` joined the settings authors can't change.
- **PDF (D15)** stays light; its links take the accent color.
- **Print (D16).** The top bar, sidebar, actions and forms are left out, on light colors.

## Differences from the plan

- **Form buttons choose their look from their words.** `ActionForm` makes Delete, Remove, Archive, Turn off and similar buttons look dangerous, small chores (Dismiss, Mark read, Open) secondary, and the rest primary, unless a screen says otherwise. No screen had to list each button.
- **The home screen's title is "Welcome, name"** instead of the product name, and its sections are cards in two columns.
- **"Create" in the page's action bar jumps to the existing "New page below this one" form** at the bottom of the page, rather than opening a new dialog. The form and its permission are unchanged.
- **The export panel became a dialog,** opened by an Export button in the action bar. A dialog can't open from inside the More menu.
- **Search's filters are in a "Filters" section that starts open when one is in use.**
- **The editor shows no sidebar,** to leave room to write.
- **D22 was not met, and its fallback was not built.** See Validation results. Measured, the sidebar of a 500-page space costs about 85 ms and 89 KB; the page screen without it already takes about 420 ms. Loading branches when opened would save at most those 85 ms, so it couldn't reach 300 ms. Instead, closed branches are no longer drawn, which brought the HTML under the 200 KB goal without a new read path. Your decision is needed (Remaining issues).
- **A space's sub-screens show the sidebar only to people who may view the space.** Settings, trash and requests can be opened by people who manage a space without viewing it; for them the sidebar is left out instead of turning the screen into "Not found".
- **New tests and helpers outside the plan's list:** `tests/helpers/sample-space.ts` (a space with most kinds of content, for the look tests), `tests/helpers/theme-tokens.ts` (reads the tokens for the contrast test), `src/infrastructure/color/contrast.ts` (WCAG contrast, shared by the editor's initials and the tests), `screenshotFolder()` in `src/config/tooling-env.ts`.

## Incidents

- **Constants exported from client components were references on the server.** The sidebar cookie's name and the menu item classes lived in `"use client"` files, so server components got a reference instead of the string. The sidebar forgot it was hidden after a reload; the new appearance test found it. Both moved to plain modules (`sidebar-state.ts`, `menu-styles.ts`), and no other client file exports a value a server component uses.
- **Buttons without classes looked like text** once Tailwind's reset applied. A base style now makes them secondary buttons.
- **axe found three kinds of problem**, all fixed: the logo link's and avatar button's names didn't contain their visible text, and the editor's task checkboxes were 16 px (WCAG 2.2 asks for 24).
- **Times showed "UTC" twice** where screens added it after the new formatter; found in the screenshots and removed.
- **The permission matrix's coverage check failed** on the first full integration run: the account module's two new functions had no entries. `setMyAppearance` joined it as an own-account operation (allowed during two-step setup), and `getMyAppearance` the list of unprotected functions, as it only reads the caller's own choice. A new integration test covers both.
- **Browser tests needed updating in 8 files** where actions moved into menus or where the sidebar added a second match for a name (D20): opening More, the person menu, the Export dialog or Filters first, or looking only in the main area. Nothing was removed or weakened; where a test checks a link is absent, it opens the menu first. The new test file also first reused `lou@example.com`, already taken by `files.spec.ts`.
- **One browser run lost a navigation** (`net::ERR_ABORTED` going to `/sbus` while setting up `comments.spec.ts`). It didn't happen again in the next full run.
- **One unit test** (`macro-rules.test.tsx`) expected the old ISO date and was updated.
- **Shell edits with quotes failed** a few times; the edits were redone with scripts in the scratchpad. Temporary scripts for D22 were deleted after use.

## Migrations

`0020_appearance.sql`: one column with a default and a check constraint. Reviewed. `db:generate` reports no changes.

## Validation results

| Check | Result |
|---|---|
| `npm ci`, lint, typecheck, build | Lint, typecheck and build pass. `npm ci` not run locally; CI installs with it |
| `npm audit --omit=dev` | 0 vulnerabilities |
| Licenses of new packages | `lucide-react` ISC; `@axe-core/playwright` and `axe-core` MPL-2.0, test only |
| `db:generate` | No changes |
| Permission matrix | `getSpaceSidebar` is in the page matrix for every kind of actor, with a check that each sees in the sidebar exactly the tree they may see, and joined its coverage check. `setMyAppearance` and `getMyAppearance` are in the account matrix |
| Every page states its access | No new screens. The new check in `look-and-feel.spec.ts` also fails if a screen is added without joining the accessibility list |
| axe, WCAG 2.2 A and AA | Every one of the 48 screens, in light and dark mode: no violations |
| Rules broken on purpose | 3 breaks, all caught: a muted text color below 4.5:1 (4 unit tests failed), a sidebar listing every page of the space (8 page matrix tests failed), icon buttons without names (axe failed the page screen) |
| Measured (D22), production build, 10,001 pages in 22 spaces, 1,050 restricted, medians of 7 | **Not met.** A page in the 500-page space: 506 ms and 171 KB (goals 300 ms and 200 KB). A page in a 1-page space: 422 ms and 82 KB. The 500-page space home: 228 ms and 165 KB. Before closed branches stopped being drawn, the page was 504 ms and 647 KB |
| No Atlassian names, icons or copy | Searched `src` and `public`: only the existing paste converter for HTML copied from Confluence (3.8), which shows nothing |
| CI | GitHub Actions passed on `a14940b`, as reported by the owner |

## Tests executed

| Suite | Result |
|---|---|
| Unit | 779 passed |
| Integration | 4,687 passed, 1 skipped (real ClamAV) |
| Browser, production build (CI mode) | 116 passed |
| Browser, `next dev` | Not completed; the run was stopped to free the ports for the owner's testing |

## Not tested

- Screen readers. axe and the keyboard tests cover names, roles and focus, not how a reader announces them.
- Browsers other than Chromium, and real phones; the phone test uses Chromium at 375 by 740 with touch.
- Printing, beyond reading the print stylesheet.

## Files changed

- New: `src/app/content.css`, `src/app/theme.test.ts`, `src/components/` `app-bar.tsx`, `appearance-choice.tsx`, `avatar.tsx`, `dates.tsx` (and test), `logo.tsx`, `menu.tsx`, `menu-styles.ts`, `sidebar-frame.tsx`, `sidebar-state.ts`, `space-sidebar.tsx`; `src/http/appearance.ts`, `src/http/shell.ts`; `src/infrastructure/color/contrast.ts`; `src/modules/pages/space-sidebar.ts`; `public/icon.svg`; `drizzle/migrations/0020_appearance.sql` and its snapshot.
- Changed: `globals.css`, the root layout, 37 of the 48 screens directly (the rest take the look from the shared components), most of `src/components/`, `src/http/page-data.ts`, `src/modules/auth/account.ts`, `src/db/schema/users.ts`, `src/modules/collaboration/live-protocol.ts` (colors), `src/modules/import-export/pdf-write.ts` (link color), `src/config/tooling-env.ts`, `package.json`, `package-lock.json`.
- Tests: new `tests/e2e/look-and-feel.spec.ts`, `tests/integration/auth/appearance.test.ts`, `tests/helpers/sample-space.ts`, `tests/helpers/theme-tokens.ts`; changed the page and account matrices, `live-rules.test.ts`, `macro-rules.test.tsx`, and 8 browser test files.
- This report and the Phase 16 plan.

## Risks

- **Contrast holds for the tokens, not for every combination.** The unit test checks the pairs screens use. A new screen that puts a token on a surface it wasn't checked against could fall short; axe in the browser test is the second net.
- **The sidebar sends the whole visible tree** with every space and page screen (D22).
- **`light-dark()`** needs browsers from 2024 on (Chrome 123, Firefox 120, Safari 17.5). Older browsers show neither mode's colors correctly.

## Remaining issues

- **D22: the page screen takes about 500 ms in a 10,001-page installation, against the goal of 300 ms.** Choices: accept it for now and look at the page screen's loads in Phase 18's load validation (my recommendation, since the sidebar is only about 85 ms of it); or have the page screen load comments, files and requests after the text appears, which is work beyond this phase.
- From earlier phases: D28 for space copies, whether carrying out a space move should take an idempotency key, the `next dev` timeouts on first compiles, the SBUs-on-profile question from Phase 13, the `next dev` compare test that fails at random, and the editor's `commands` error.

## Next-phase readiness

Phase 17 can add a strict Content Security Policy without allowing inline scripts for the theme: the mode is set on the server and in CSS.
