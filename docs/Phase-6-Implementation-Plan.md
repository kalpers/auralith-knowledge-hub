# Phase 6: Full Editor Implementation Plan

**Status: approved by the owner, 2026-11-25 (C1 to C5 and D1 to D23 as recommended).**

## Purpose

Writers get the full editor (3.1 to 3.4 and 3.6 to 3.11), working with several editors at once. Readers see the result. Media (3.5) is Phase 7.

## Starting state, checked 2026-11-25

- Phases 4 and 5 are accepted. CI passed on `e7fcfe9`, as reported by the owner.
- Content is schema version 1: paragraphs, headings, basic marks, lists, quotes, dividers and links. `content.ts` checks it and `page-content.tsx` renders it.
- The collaboration process refuses browsers with another schema version.
- Finding people is limited to people who manage access (`searchPeople`).
- The owner chose to leave look and feel to Phase 16, so screens stay plain.

## Conflicts needing a decision

| ID | Conflict | Recommendation | Reason |
|---|---|---|---|
| C1 | 3.4 collects tasks under My tasks, which the roadmap puts in Phase 13. Notices are Phase 9. | **Build tasks with assignee and due date now, each with its own ID. Phase 13 collects them from published versions, and Phase 9 sends notices.** | The same approach as search in Phase 4 C6. |
| C2 | 3.7 mentions and 3.4 assignees need a list of people, but only access managers can search people. | **Someone editing a page can find active people who can view that page, by name, 10 at a time, without email addresses.** Readers of never-published pages are those who can edit it. | It shows no more than needed, and nobody is mentioned on a page they can't open. |
| C3 | 3.8 keeps "headings, lists, tables and links" when pasting. Images wait for Phase 7. | **Pasted images are left out, and the editor says how many.** | Silent loss would look like a fault. |
| C4 | 3.4 doesn't say whether readers can tick a task. Published versions can't change. | **Only in the editor, taking effect on publish. Phase 13 can revisit it.** | Ticking on a published page needs state outside versions. |
| C5 | 3.6 lets organization admins choose embed sites, but a site allowed today may be removed later. | **Check the list when a page is shown. An embed no longer allowed shows as a link.** Publishing also refuses an embed that isn't allowed. | Removing a site takes effect everywhere at once, without changing versions. |

## Decisions for the owner

| ID | Question | Recommendation | Reason |
|---|---|---|---|
| D1 | Schema version? | **Version 2, which accepts everything in version 1. Version 1's checker is kept unchanged. Open drafts need no conversion.** A browser with the old editor is asked to reload. | `README.md` 4: older versions stay readable. |
| D2 | Colors? | **A fixed set of 8 text colors, 8 highlights and 8 cell colors, stored as names.** | Every pair can be made readable, and Phase 16 can adapt them to dark mode. |
| D3 | Alignment? | **Left, center or right, on paragraphs and headings.** | 3.1. |
| D4 | Tables? | **Header row and column, merged cells, column widths and cell colors. At most 50 columns and 1,000 rows. No table inside a table.** | 3.2, with limits the server can check. |
| D5 | Sorting tables? | **Readers can sort by a column for themselves. Editors can sort the rows for everyone.** Not offered where cells are merged across rows. | 3.2 says sorting without saying for whom. |
| D6 | Tables and live editing? | **The server checks limits and spans. Uneven rows, which merging can cause, are repaired by the editor and shown safely to readers.** | Two people changing one table must never block publishing for long. |
| D7 | Panels, expands and columns? | **Panels in 4 kinds, each with an icon and a spoken label. Expands have a title. 2 or 3 columns in set widths. Columns and expands can't contain themselves.** | 3.3, and color is never the only signal. |
| D8 | Code? | **A code block with a language from a fixed list of about 35, highlighted on the server for readers.** Unlisted languages show as plain text. | 3.3. Readers download no highlighter. |
| D9 | Status labels? | **Up to 40 characters in one of 6 colors.** | 3.3. |
| D10 | Tasks? | **Checkbox, text, optional assignee and due date, nested as lists are.** A copied or pasted task gets a new ID. | 3.4, ready for Phase 13. |
| D11 | Mentions? | **Store the person's ID only. The current name is looked up when shown.** Anonymized people show as such. | 13.6. A stored name could never be anonymized in old versions. |
| D12 | Dates? | **Only as task due dates, stored without a time.** | 3.1 to 3.7 list no date element. |
| D13 | Embeds? | **Organization admins keep a list of site names, empty at first. Only `https`, the exact site or its subdomains if chosen. YouTube and Vimeo links become their player address.** | 3.6. Nothing loads from elsewhere unless an admin decides so. |
| D14 | Showing embeds? | **Nothing loads until the reader clicks "Show content from example.com". Then in a sandboxed frame without a referrer.** | Opening a page doesn't tell other sites who reads it. |
| D15 | Mermaid? | **Stored as text. Drawn in the browser in its strict mode, without HTML labels, and shown as an image, which can't run scripts. Loaded only on pages with a diagram. At most 20,000 characters, with an author's description for screen readers. A faulty diagram shows its text.** | 3.10 and 3.9. Its code is large and parses text others wrote. |
| D16 | Emoji? | **Ordinary Unicode characters, through a picker and `:name`.** | No images to store or load. |
| D17 | Slash menu? | **`/` at the start of a line or after a space. Search, arrow keys, Enter and Escape, announced to screen readers. Holds only what works today.** | 3.7, with no placeholders for later phases. |
| D18 | Markdown shortcuts and keys? | **Headings, lists, tasks, quotes, code, dividers and inline marks. A dialog on `Ctrl+/` lists all keyboard shortcuts.** | 3.7. |
| D19 | Pasting? | **The browser reads pasted HTML without running it, keeps what the schema has and drops the rest. Word's list markup, Google Docs' bold wrappers and Confluence's panels and code are converted. Markdown pasted as plain text can be converted on request.** The server's check still applies. | 3.8. |
| D20 | Toolbar? | **Grouped: text style, marks, colors, alignment, lists, insert, undo. Table controls appear inside a table.** All reachable by keyboard. | The present row of buttons can't grow. |
| D21 | Phones? | **Text, basic marks, lists, tasks and links. Other content can be read, moved over and deleted, but not inserted.** Tested at phone width. | 3.11. |
| D22 | Limits? | **1 MB and 100 levels stay. Also 50 embeds and 50 diagrams a page.** | Bounds what a reader's browser must do. |
| D23 | Packages? | **Tiptap `table`, `text-style`, `text-align`, `highlight`, `list`, `code-block`, `mention` and `suggestion`, all 3.35.0; `lowlight` 3.3.0; `mermaid` 12.3.0; `emojibase-data` 18.0.0; `@floating-ui/dom` 1.8.0.** Panels, columns, expand, status and embeds are ours. | Checked today. See below. |

## License check, 2026-11-25

All direct packages are MIT. In the trees read, everything they bring in is MIT, ISC, BSD, Apache-2.0 or Unlicense, except:

| Package | License | Use |
|---|---|---|
| `elkjs` (through `mermaid`) | EPL-2.0 or GPL-3.0-or-later | **Taken under GPL-3.0-or-later**, which AGPL-3.0 allows |
| `dompurify` (through `mermaid`) | MPL-2.0 or Apache-2.0 | Taken under Apache-2.0 |
| `khroma` (through `mermaid`) | Not stated in its package details; its license file is MIT | Nothing more needed |

The dependency trees of `mermaid`, `lowlight`, `extension-table` and `suggestion` were read and audited, with 0 vulnerabilities. For the other packages only their own license was read. All are checked again when installed.

## Tables

| Table | Change |
|---|---|
| `embed_sites` | New: organization, site name, whether subdomains count, who added it and when. Unique by name |

No change to drafts or versions.

## Commands and queries

New: find people for a page, names for a page's mentions, list, add and remove embed sites. Changed: get page, get draft, list discarded drafts and publish, which now resolve people and embeds. Adding and removing sites is audited.

## Security rules

- Nothing the server doesn't know is accepted, and nothing is rendered as raw HTML. Highlighted code is built as React elements.
- Finding people needs `page.edit`, checks each person with the page engine, and returns IDs and names only.
- Embed addresses are checked on the server at publish and at every display, never only in the browser.
- Diagram text is never placed in the page as HTML or SVG markup.
- Hostile pasted content is tested through both the browser and the server check.

## Out of scope

Images, files and video (Phase 7), My tasks (13), notices for mentions and tasks (9), macros and templates (12), comments (10), equations, table formulas, smart link previews, suggested edits, dark mode and visual design (16).

## Tests

- **Unit:** every node and mark accepted and refused, version 1 content unchanged, both checkers against the editor's schema, Yjs round trips, embed addresses, player links, paste conversion from saved Word, Google Docs and Confluence samples, sorting, emoji and slash search.
- **Integration:** finding people for each kind of access, restricted and unpublished pages; names after anonymizing; embed sites, audit and immediate removal; publishing refusals; a version 1 draft opened, edited and published as version 2; two editors changing one table, list and task.
- **Permission matrix:** every new operation and kind of actor.
- **Rendering:** hostile content in each node never becomes a script, attribute or unchecked address.
- **Browser:** each feature made, published and read; keyboard only use of the toolbar, slash menu and dialogs; pasting; two people in one table; embed allowed, shown and removed; a hostile and a faulty diagram; phone width; old editor asked to reload.

## Validation checklist

- [ ] `npm ci`, lint, typecheck, build, `npm audit --omit=dev`
- [ ] Licenses of everything installed
- [ ] Unit and integration tests, in PowerShell
- [ ] Browser tests, with `next dev` and against the production build
- [ ] `db:generate` reports no changes; migrations reviewed and applied over Phase 5 data
- [ ] Every operation is in the permission matrix and every page states its access
- [ ] Important rules broken on purpose are caught by tests
- [ ] Pages without a diagram don't load Mermaid; size of the reading page measured before and after
- [ ] A 1 MB page with large tables and code opens, edits and publishes, with times measured
- [ ] No content in audit, outbox or logs
- [ ] No secret is in the repository
- [ ] CI passes after a push, otherwise reported as not run

## Required Phase Completion Report

`docs/Phase-6-Completion-Report.md`, with the same sections as before.
