# Phase 16: Look and Feel, Accessibility, Light and Dark Modes Implementation Plan

**Status: approved by the owner, 2026-11-29. C1, C2 and D1 to D22 as recommended.**

## Purpose

Auralith Knowledge Hub gets one designed look across every screen: a layout and workflow that people who know Confluence find familiar (top bar, space sidebar with the page tree, a page with its actions above the text), with an original name mark, colors, icons and text (`README.md` 1, Project Decisions "Design"). Every screen works in light and dark modes, meets WCAG 2.2 AA, and is usable on phones for reading and commenting (3.11).

## Starting state, checked 2026-11-29

- Phase 15 is accepted and committed (`669b764`, CI passed). The working tree is clean.
- Styling is Tailwind CSS 4 (`@import "tailwindcss"` in `src/app/globals.css`) with no theme, no tokens and no dark mode. Screens use bare classes such as `border p-1` and `underline` (429 `className` uses). Content styles (panels, status labels, eight named content colors, code highlighting, comparison, comment marks, live carets) are fixed light hex values in `globals.css`.
- Every signed-in screen uses `components/signed-in-page.tsx`: a row of links and a search box above a centered 42 rem column. Sign-in, invitation, reset and two-step screens use the plain `Page` in `components/fields.tsx`. There is no sidebar, no skip link and no icon set. The space page tree (`components/page-tree.tsx`) is only on the space home.
- The page screen shows about 10 actions as a row of underlined links, followed by favorites and watch buttons, export, labels, owner and published lines.
- Dates are shown as ISO `YYYY-MM-DD` (20 places), in UTC.
- Fonts are the browser default. Noto Sans is bundled only for PDFs (`assets/fonts/`). The PDF writer has its own fixed light colors (`pdf-write.ts`).
- Mermaid draws diagrams with its default light theme; `themeCSS` and `fontFamily` are locked from authors.
- Emails are plain text. No user setting exists for appearance. The last migration is the Phase 14 one; Phase 15 had none.
- No automated accessibility checks. Browser tests mostly find elements by role and name, which a new layout will partly break.
- Owner direction (2026-11-25): a Confluence-like layout and workflow, with original appearance and no Atlassian branding, icons, colors or copy.

## Conflicts needing a decision

| ID | Conflict | Recommendation | Reason |
|---|---|---|---|
| C1 | "Confluence-like" layout versus "original design, no Atlassian branding, icons or copy" (`README.md` 1, `CLAUDE.md`). A close copy of Confluence's screens could read as imitating its trade dress. | **Follow the familiar structure only: top bar, collapsible space sidebar with the tree, breadcrumbs, title, a primary Edit button and a "More" menu. Everything visible is ours: the Auralith Knowledge Hub name mark, a palette away from Atlassian blue (D3), an open icon set (D5), our own wording, spacing and shapes. No Atlassian product names, icon shapes or phrases.** | Common documentation-tool conventions are not anyone's brand. The visible identity stays original. |
| C2 | The rule "every new read path joins the permission matrix". Showing the page tree in the sidebar of every page screen (D7) is a new use of the space tree on a screen that didn't show it. | **Reuse the existing filtered tree query unchanged, and add the page screen's sidebar to the page tree matrix: a restricted page never appears in it, for every kind of actor.** | No new query, but the new place is tested as the rule asks. |

## Decisions for the owner

### Identity and theme

| ID | Question | Recommendation | Reason |
|---|---|---|---|
| D1 | How are colors defined? | **Semantic CSS variables in `globals.css` (surface, raised surface, text, muted text, border, accent, accent text, focus, success, warning, danger, info), with light and dark values, mapped into Tailwind 4 with `@theme`. Screens use only these tokens, never raw hex. The eight content colors (3.1, 3.2) and panel kinds get a light and a dark value each.** | One place to change the look; dark mode becomes a token swap rather than a second set of classes. Stored content keeps its named colors, so no content changes. |
| D2 | How do light and dark modes work? | **Three choices per person: System (default), Light, Dark, stored on the account. The server writes `data-theme` on `<html>`; System follows `prefers-color-scheme` in CSS. No script runs before the page draws, so there is no flash and nothing that a strict Content Security Policy in Phase 17 would have to allow. Signed-out screens follow the system.** | Stored on the account so it follows the person between browsers. CSS-only avoids an inline script. |
| D3 | Palette? | **An original palette: deep teal accent (about `#0f6b66` in light, a lighter teal in dark), warm neutral grays, and the existing eight content colors adjusted so every pair reaches the contrast in D10. Shown to the owner as a sample screen before the screens are rebuilt.** | Clearly distinct from Atlassian blue. A sample lets you change it cheaply before 60 screens use it. |
| D4 | Fonts? | **The system font stack (Segoe UI, San Francisco, Roboto, Noto and fallbacks) and a system monospace stack. No web font is downloaded.** | Free, fast, and covers every script titles may use (2.12), unlike a bundled Latin font. |
| D5 | Icons? | **`lucide-react` (ISC), imported per icon. Every icon is decorative next to a text label, or has an accessible name when alone.** | Free, original, AGPL-compatible, small when tree-shaken. Not Atlassian shapes. |
| D6 | Name mark? | **"Auralith Knowledge Hub" in the system font with a simple original glyph (an open book outline drawn as one SVG), used in the top bar, sign-in screens and the browser tab icon.** | Gives the product an identity with no trademark borrowed. The name itself still needs the trademark check noted in Project Decisions. |

### Layout and workflow

| ID | Question | Recommendation | Reason |
|---|---|---|---|
| D7 | Overall layout? | **Top bar on every signed-in screen: name mark (to Home), Spaces, Search box that also opens quick find (Ctrl+K, 8.4), My tasks, notifications bell with the unread count, and a person menu (profile, account, notification choices, appearance, administration if allowed, sign out). Space and page screens add a left sidebar: space name, space home, the filtered page tree (current page shown, its branch open, others collapsed), and space links the person may use (settings, templates, trash, requests, import). The sidebar can be collapsed, and is a drawer on narrow screens.** | The familiar structure from C1. The tree on page screens is the main navigation people expect. |
| D8 | Page screen? | **Breadcrumbs, then the title, then one line: owner, published date and by whom, verification tag, unpublished-changes note. An action bar: Edit (primary), Share, Watch, favorite star, and a More menu with History, Export, Move/copy/delete, Restrictions, Verify, Save as template, Import Markdown below and Discarded drafts, each shown only when allowed as today. Labels under the title, the text in a readable column (about 46 rem), then files, comments and pages below. "New page below this one" moves into a Create button in the action bar.** | Turns a row of 10 links into the usual layout. Only placement changes; every action and its permission stays as it is. |
| D9 | Other screens? | **The same shell and shared components (buttons in primary, secondary and danger kinds, fields, select, checkbox, menus, tabs, tables, notices, empty states, badges, avatar with initials or photo) for every screen: home, spaces, SBUs, groups, search, notifications, tasks, favorites, recent, labels, profiles, account, admin screens, templates, history and compare, restrictions, share, verify, organize, trash, requests, import, copy, editor. Sign-in, invitation, reset and two-step get a centered card with the name mark. The editor keeps its layout, restyled, with the toolbar as one bar that wraps or collapses on phones.** | One consistent look. No screen keeps the plain style. |
| D10 | Accessibility target? | **WCAG 2.2 AA: text contrast 4.5:1 (3:1 for large text and controls) in both modes, a visible focus ring everywhere, a "Skip to content" link, landmarks (header, nav, main), one `h1` per screen, labeled fields and icon buttons, keyboard use of every menu, tree and dialog (Esc closes, focus returns), targets at least 24 by 24 px, `prefers-reduced-motion` respected, and text that reflows at 320 px wide and 200% zoom.** | The common standard. It covers what a team of 10 to 100 people needs. |
| D11 | Menus and drawers? | **A small shared disclosure component: a button with `aria-expanded` that opens a list of links and buttons, closes on Esc or outside click, and returns focus. Not the full ARIA `menu` role.** | The disclosure pattern is simpler and works better with screen readers for lists of links. No new package. |
| D12 | Phones and tablets (3.11)? | **Below 640 px: sidebar as a drawer, the action bar keeps Edit and More, tables scroll sideways, comments and reading work fully, the editor toolbar keeps the basic marks and lists and puts the rest in a More menu. Full layout from 1024 px.** | 3.11: full reading and commenting on phones, basic editing; full editing on tablets and desktops. |
| D13 | Dates? | **One shared formatter: "29 Nov 2026" (and "29 Nov 2026, 14:05 UTC" where a time is shown), in a `<time datetime>` element. Still UTC, as today, labeled where a time appears.** | Readable, and unambiguous to a team across countries. Showing each person's own time zone would need the browser's zone or a setting, which no feature asks for. |
| D14 | Content in dark mode? | **Panels, status labels, content colors, highlights, table cells, code, comparison marks, comment marks and live carets each get dark values. Live editing colors (4.1) are chosen from a set that meets 3:1 against both backgrounds, with white or dark initials picked by contrast. Mermaid diagrams draw with its `dark` theme in dark mode and are redrawn when the mode changes; authors still can't change the theme.** | Every approved content feature must stay readable in both modes. |
| D15 | PDF export? | **Stays light. Only its link and heading accent colors change to the new palette.** | Paper is light. Keeps Phase 15's tested output almost unchanged. |
| D16 | Print from the browser? | **A print stylesheet for the page screen: no top bar, sidebar, actions or comments form; light colors.** | Small, and people expect printing a page to print the page. |

### General

| ID | Question | Recommendation | Reason |
|---|---|---|---|
| D17 | Tables? | **`users.appearance` text, `system`, `light` or `dark`, default `system`, with a check constraint. One generated migration. Changed only by the person, on the account screen and in the person menu, through the existing accounts module. Not audited.** | Smallest change that follows the person (D2). A display choice isn't a security event. |
| D18 | Packages? | **`lucide-react` (ISC) for icons. `@axe-core/playwright` (MPL-2.0, development only) for accessibility checks. Licenses of everything they bring in checked, and `npm audit --omit=dev` clean, before installing.** | Both free and compatible with AGPL-3.0. axe is only used in tests. |
| D19 | How is accessibility tested? | **A browser test that signs in as a space editor and an admin and runs axe (WCAG 2.2 A and AA rules) on every screen listed in the screen access check, in light and dark modes, failing on any violation. Keyboard tests for the menus, sidebar drawer, tree, quick find, and skip link. A unit test that reads the tokens in `globals.css` and checks every text and background pair for D10's contrast in both modes, the content colors and the live editing colors included.** | Automated checks catch most regressions. Contrast is checked as a rule, not by eye. |
| D20 | Existing browser tests? | **Keep their accessible names where possible ("Edit", "History", "Share"...). Where an action moves into More, the tests open More first. No test is removed or weakened.** | Layout changes mustn't lose coverage. |
| D21 | Screenshot comparisons? | **None committed. Screenshots of key screens in both modes are attached to the completion report for review.** | Fonts render differently on Windows and the Linux CI, so committed screenshots would fail at random. |
| D22 | Speed? | **On the Phase 11 data set (10,001 pages), a page screen with the sidebar tree of a 500-page space renders on the server within 300 ms, and its HTML is under 200 KB. If not, the sidebar loads branches below the current path when opened, through the same filtered query.** | The tree on every page view is the only new cost. |

## Tables

`users.appearance` (D17). One generated migration.

## Commands and queries

Changed: `accounts` (set appearance), the current-account loader (read appearance), every screen and shared component, `globals.css`, `diagram.tsx` (theme), live editing colors, `pdf-write.ts` (two colors). New components: app shell, space sidebar, disclosure menu, buttons and form controls, notice, badge, avatar, date. No new route handler unless D22 needs one.

## Security rules

- No permission check, action, or the condition for showing one changes. Hiding an action in a menu never replaces the server check.
- The sidebar tree uses the existing filtered query and joins the page tree matrix (C2).
- No inline script; no new external requests (no web fonts, no icon CDN).
- Diagram drawing stays in Mermaid's strict mode with the theme locked from authors.

## Out of scope

Organization branding (logos or colors set by admins), per-person time zones, new features or workflows (a global Create button, page view counts), email design, the audit viewer and security headers (Phase 17), screen reader testing beyond automated checks (D19), right-to-left layout.

## Tests

- **Unit:** token contrast in both modes (D19), live editing color contrast, date formatting, appearance validation.
- **Integration:** setting appearance only for oneself; the page tree matrix including the sidebar on the page screen (C2); unchanged permission matrix results.
- **Browser:** axe on every screen in both modes; switching appearance and seeing it kept after signing in elsewhere; keyboard use of menus, drawer, tree and skip link; a phone-sized run reading, commenting and basic editing a page; every existing test passing with the new layout.

## Validation checklist

- [ ] `npm ci`, lint, typecheck, build, `npm audit --omit=dev`, and licenses of every new package
- [ ] Unit and integration tests, in PowerShell
- [ ] Browser tests, with `next dev` and against the production build
- [ ] `db:generate` reports no changes after the migration
- [ ] axe finds no violations on any screen in either mode
- [ ] Every page states its access, and the sidebar joins the matrix
- [ ] Important rules broken on purpose are caught by tests (a low-contrast token, an unlabeled icon button, a restricted page in the sidebar)
- [ ] Measured: D22
- [ ] No Atlassian names, icons or copy (searched)
- [ ] CI passes after a push, otherwise reported as not run

## Required Phase Completion Report

`docs/Phase-16-Completion-Report.md`, with the same sections as before, and screenshots of key screens in both modes (D21).
