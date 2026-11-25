# Phase 6 Completion Report

**Status: accepted by the owner, 2026-11-25, including the Mermaid difference (D15). Committed and pushed to GitHub (`70d052e`).**

## Summary

Writers have the full editor: colors, alignment, tables, panels, expands, columns, code, status labels, tasks, mentions, embeds, diagrams, emoji, a slash menu, shortcuts and pasting from other programs. All of it works with live editing and is checked on the server. C1 to C5 and D1 to D23 were built as recommended, apart from the differences below.

## Environment

Node 26.13.0, PostgreSQL 17 (`postgres:17-alpine`), Windows 11. Added `@tiptap/extension-table`, `extension-list`, `extension-code-block` and `suggestion` 3.35.0, `lowlight` 3.3.0, `mermaid` 12.3.0, `emojibase-data` 18.0.0 and `@floating-ui/dom` 1.8.0. The licenses of everything installed were read. They match the plan.

## Policies

- Content is schema version 2. Version 1's checker is kept in `content-v1.ts`, and a test fails if it changes.
- Mentions and assignees are stored as IDs. Names are looked up when shown.
- Embeds are checked at publish and at every display. Nothing loads from another site until the reader clicks.
- Highlighted code is built as React elements. Diagrams are shown only as images.

## Differences from the plan

- **D15: while drawing, Mermaid puts its own sanitized drawing into the page for a moment, to measure it.** It is then removed. The plan said diagram text is never placed in the page. A hostile diagram was tested and ran nothing.
- D19: Markdown is inserted through a "Markdown" dialog, not by converting text already pasted. It reads common Markdown, and leaves the rest and all HTML as text.
- D23: text color, highlight, alignment and mentions needed no packages, so four were not added.
- D13: the address of an embed on this same site is always refused, because a frame of ours could act as the reader.
- Code over 50,000 characters isn't highlighted. Languages number 34.
- Task IDs: publishing gives an ID to any task without one or with a repeated one.
- Paste conversions are tested in the browser, where HTML is read, instead of as unit tests.
- Controls for panels, tables, tasks and the rest appear in a bar above the text, not beside each one. Phase 16 can move them.

## Bugs found and fixed

- Panels, status labels, expands, embeds and diagrams didn't write their settings into the editor's HTML, so copying them lost the settings. Tested now.
- `next dev` browser tests waited only 5 seconds for a page to compile. They now wait 15.

## Migrations

`0008_embed-sites` adds one table. It is generated, was reviewed, and was applied over Phase 5 data. Drafts and versions are unchanged.

## Validation results

| Check | Result |
|---|---|
| `npm ci`, lint, typecheck, build | Pass |
| `npm audit --omit=dev` | 0 vulnerabilities |
| `db:migrate` twice, `db:seed`, `db:generate` | Pass, no changes |
| Permission matrix | All 5 new commands and queries. Fails if one is added without an entry |
| Every page states its access | Pass. No new pages |
| Rules broken on purpose | 27 breaks. 26 caught. The other removed a check that the page engine repeats, so it changed nothing |
| Scripts on a reading page | 235 KB without a diagram, 2.0 MB with one, uncompressed. The size before this phase was not measured |
| A 673 KB page, 900 table rows and 6,000 lines of code | Open editor 1.0 s, type 20 letters 0.4 s, publish 2.4 s, read 0.6 s, on this computer. The plan asked for 1 MB |
| No content in audit | Embed site events hold IDs only, by schema |
| `POSTGRES_PASSWORD` and `APP_SECRET` in any file git would add | Not found |
| CI | Pass on `70d052e`, as reported by the owner |

## Tests executed

| Suite | Result |
|---|---|
| Unit | 293 passed |
| Integration | 1597 passed |
| Browser, `next dev` | 50 passed |
| Browser, production build (CI mode) | 50 passed |

Tests ran in PowerShell. Both browser runs first failed on one older test, which matched a new checkbox on the settings page. The test was corrected.

## Not tested

- **Pasting from the real programs.** The samples were written by hand to match what Word, Google Docs and Confluence produce.
- **Real YouTube and Vimeo videos.** The frames send no referrer (D14), and YouTube may refuse to play without one. Please try one.
- Dragging column widths, merging and splitting cells in the browser, and screen readers.
- Pasting very large text. Filling the Markdown box with 190 KB took 103 s with the test tool, before any of our code runs.
- Browsers other than Chromium, and real phones.

## Files changed

`src/app/`, `src/components/`, `src/db/`, `src/http/`, `src/modules/`, `drizzle/migrations/`, `tests/`, `playwright.config.ts`, `package.json` and the lock file, and the Phase 6 plan.

## Risks

- Mermaid is large and parses text others wrote. It is kept to strict mode and to pages with a diagram.
- An allowed embed site learns who opens its content, after a click.
- Someone editing a page can learn the names of people who can view it (C2).
- Two people sorting or restructuring one table at once can duplicate rows.

## Remaining issues

- Phase 7 adds images. Phase 9 sends notices for mentions and tasks. Phase 13 collects My tasks. Phase 16 does the visual design.
- From earlier phases: a production migration runner (Phase 19), a separate database user (Phase 17), HTTPS cookies and a real SMTP server untested, confirm the GitHub repository is private.

## Next-phase readiness

Ready to plan Phase 7 after owner review.

## After acceptance

The owner tried the untested items on 2026-11-25. A YouTube link worked. Pasting from Word lost its formatting, with these causes, now fixed:

- **Bold was removed.** Word writes `mso-bidi-font-weight:normal` on real bold, which the rule for Google Docs' false bold matched.
- Word's Title and Subtitle styles, and headings from Word on the web, became plain paragraphs. They become headings.
- Text colors, highlights and cell shading were dropped. They become the nearest of the editor's colors (D2).

The owner confirmed the fix with a real Word document. Fonts, text sizes and spacing are still dropped, because the editor has none (3.8). Unit tests pass (310), with lint and typecheck. A new browser test covers this. It has not been run in the app, because the owner's server was using the port. The same paste code was run in Chromium by itself, before and after the fix, with that test's sample.
