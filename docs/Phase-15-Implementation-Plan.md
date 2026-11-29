# Phase 15: Import and Export Implementation Plan

**Status: approved by the owner, 2026-11-27. C1, C2 and D1 to D24 (with D1a) as recommended. D25 added after the owner's review and approved, 2026-11-28.**

## Purpose

A person with export permission can export a page, or a page and every page below it, to PDF or Markdown, getting only the pages they can view (14.1). A person who can create pages can import Markdown files or a ZIP of them into a space, as new pages in a tree (14.2).

## Starting state, checked 2026-11-27

- Phase 14 is accepted and committed (`12855d0`, CI passed). The only change in the working tree is the Phase 14 report's status line.
- `space.export` exists (10.2) and still works in an archived space. A new SBU space gives its SBU view, comment and edit only (10.3), so by default only space admins and personal space owners can export. Shares with another SBU can't include export (Phase 3). A space admin can grant it to the SBU, a group or a person. `pageAccess` turns it into `page.export` on each page the person can view (published, or unpublished for people who can edit). Today it is used only to copy a space (Phase 14 D21). There is no `import-export` module yet, though `README.md` 5 lists it.
- Readers see published versions. Content is the schema in `pages/content.ts` (version 4): paragraphs, headings 1 to 4, lists, task lists, quotes, code, rules, panels, expand sections, columns, tables with merged cells and colors, embeds, Mermaid diagrams, media (a file at one version) and six macros. Inline: marks, links, page links by ID, mentions, status labels, comment marks.
- Macros are worked out for each reader when a page is read (`pages/macros.ts`), never stored.
- `components/editor/markdown.ts` reads a common part of Markdown into blocks for the editor's "Insert Markdown". It reads no HTML and no images. It runs only in the browser.
- Uploads (`files/uploads.ts`) store the bytes first, outside any transaction, then attach the file in a transaction. Leftover stored objects are cleaned up hourly. The size limit is the organization's `maxFileMegabytes` (100 MB by default). ClamAV scanning is optional.
- Retryable commands use `runIdempotent`. `publishCopy` publishes a copied page as a new version in one statement set, as used by space copies.
- No PDF, ZIP or Markdown package is installed. The last migration is `0019_space-moves-copies.sql`.

## Conflicts needing a decision

| ID | Conflict | Recommendation | Reason |
|---|---|---|---|
| C1 | The include page macro (11.4) shows another page's content to anyone who can view it. Exporting that page would take the included content out of a space where the person may have no export permission (14.1, 10.2). | **An included page's content is in the export only if the person has `page.export` on it. Otherwise the export says "This included page isn't part of the export" with a link if they can view it. Page lists from macros (child pages, pages by label, recently updated) show titles and links, as on screen.** | Export permission stays per space. Titles and links are what the page already shows the reader. |
| C2 | 2.12 supports titles in any language. A PDF needs fonts in the file. Fonts covering every script (Chinese, Japanese, Korean, Arabic, Indic) add 20 MB or more to the package. | **Bundle Noto Sans and Noto Sans Mono (OFL-1.1, Latin, Greek and Cyrillic). Text in other scripts shows as empty boxes in a PDF, said in the export dialog. Markdown keeps every language. Record nothing in `accepted-risks.md` unless you want it there.** Alternative: a setting in `src/config/` naming extra font files an installation adds. | Small and free. The audience is 10 to 100 people, most likely in one or two scripts. The alternative can come later without changes to stored data. |

## Decisions for the owner

### Exporting (14.1)

| ID | Question | Recommendation | Reason |
|---|---|---|---|
| D1 | Who may export, and which pages? | **The person needs `page.export` on the page chosen. For a tree, every page below it with `page.export` is included. A page they can't view hides everything below it, as on screen (10.4). Hidden and missing pages give the same response.** | 14.1, `README.md` 6. |
| D1a | Should SBU members get export in new spaces by default? | **No. 10.3's defaults stay. The Export menu is shown only to people who have it, and the space permission screen already offers Export to grant.** | 10.3 is approved as view, comment and edit. Changing defaults would widen access in every existing space without anyone choosing it. |
| D2 | Draft or published? | **Always the published version. A page never published is left out, and its published child pages move up a level in the export.** | `README.md` 4: export uses versions, never the draft. |
| D3 | How big? | **Up to 500 pages, as page copies (Phase 4). Larger trees are refused with the count. Built while the person waits, streamed to them, with at most 2 exports running for one person and 4 in all; the rest are told to try again shortly.** | No new job table or storage of exports. A concurrency cap like uploads', not a rate limit (Phase 17). |
| D4 | Markdown shape? | **One page with no files: a `.md` file. Otherwise a ZIP: `Title.md`, its child pages in a folder `Title/`, and files in `files/` next to the page that uses them. File names are titles with unsafe characters replaced, shortened and numbered if they clash.** | The same shape import reads (D11), so exporting and importing again keeps the tree. |
| D5 | Markdown for content Markdown can't hold? | **GitHub-flavored Markdown. Panels become quotes starting with their kind ("**Warning:**"), expand sections a bold title and their content, columns their contents one after another, status labels `[Label]`, mentions `@Full Name`, diagrams a `mermaid` code block, embeds a link, merged cells repeated, colors, underline and alignment dropped. Macros are worked out for the person (C1). Media is a link or image to the file in the ZIP.** | Markdown has no equivalent. Nothing that the reader could see is lost as text. |
| D6 | PDF engine? | **pdfmake 0.3 (MIT, built on pdfkit), run in the web process from the content JSON. No browser on the server.** Alternative: headless Chromium printing the page, which renders everything but adds about 300 MB, a browser running on the server and work in Phase 19. | Small, free and safe. It never runs page content. |
| D7 | PDF contents? | **A4 or Letter, chosen at export (A4 by default). Each page starts on a new sheet, with its title, space and published date, and a contents list and bookmarks for a tree. Page numbers in the footer. PNG and JPEG images are drawn. Other files, including GIF, WebP, SVG (never drawn, 7.2), video and PDF, show as their name and caption. Diagrams show their description and Mermaid source. Links work. Fonts as C2.** | Drawing Mermaid needs a browser (D6). SVG is never rendered by policy. |
| D8 | Links between pages? | **To a page in the same export: a link inside it (relative `.md` path, or a PDF link to its sheet). To another page the person can view: its full address in the app. Otherwise the link's text only.** | Links keep working where they can, and never reveal a hidden page. |
| D9 | Comments and history? | **Not exported. Comment marks are dropped.** | Comment export is Later (area 6). |
| D10 | Audit? | **`pages.exported` once per export: the top page, format, whether a tree, and the counts of pages and files. Never titles, names or content.** | It takes content out of the system, and `README.md` 7.9. |

### Importing (14.2)

| ID | Question | Recommendation | Reason |
|---|---|---|---|
| D11 | What can be imported? | **One or more `.md` files, or one ZIP. In a ZIP, `Name.md` with a folder `Name/` holds that page's child pages. A folder without a matching file becomes an empty page named after it. Files other than `.md` are used only if a page refers to them (D14); the rest are listed as skipped.** | 14.2. The shape export writes (D4). |
| D12 | Where, and who? | **Under a page or at a space's top level, with create permission there, as creating a page (`requirePlacement`). Not into an archived space.** | Same rule as creating a page. |
| D13 | Markdown reading? | **CommonMark with GitHub extensions (tables, task lists, strikethrough, autolinks), using `mdast-util-from-markdown` with `micromark-extension-gfm` and `mdast-util-gfm` (all MIT). HTML is kept as plain text, never read. Headings 5 and 6 become level 4. YAML front matter is removed, and only its `title:` line is used. The editor's "Insert Markdown" switches to the same converter, moved to `modules/import-export`.** | The existing reader handles a small part of Markdown, which is fine for pasting but loses real documents. One converter keeps import and the editor the same. Every result goes through `parseContent` on the server (3.9). |
| D14 | Images and other files? | **A relative path to a file in the ZIP becomes a file of that page: images as images with their alt text, other files as file links. It follows the upload rules: the size limit, kinds that only download (7.2), and scanning if on (7.5). Addresses on the internet stay links and are never fetched.** | Fetching would let an import reach other servers. |
| D15 | Titles? | **The front matter title, else a level 1 heading at the very top (removed from the body), else the file name. A clash with a page in the space, or between imported pages, is shown in a preview, with a free title suggested ("Title 2") that the person can change, as restoring does (2.12).** | 2.12 asks for a new title on a clash. A suggestion saves typing for many pages. |
| D16 | Links between imported files? | **A relative link to another imported `.md` file becomes a page link by ID (2.11). Anything else relative becomes plain text.** | Links survive later renames. |
| D17 | Published or draft? | **Published as version 1 by the importer, change note "Imported", by default. A checkbox keeps them as unpublished drafts instead.** | 2.2: anyone who can create here can publish. Most imports are finished documents. |
| D18 | Size, steps and transaction? | **Up to 500 pages, 2,000 entries in a ZIP, the organization's file size limit for each file, and 500 MB unpacked; refused otherwise, before anything is stored. Two steps: a preview (pages, clashes, skipped files) and the import, which sends the same files again with the chosen titles. Files are stored first, then one transaction creates, attaches and publishes, with an idempotency key. On failure the stored files are released.** | `README.md` 7.3 and 7.5. Sending the file twice needs no table to hold uploads between steps. Limits guard against ZIP bombs. |
| D19 | Audit and notices? | **`pages.imported` once: the top page or space, counts of pages and files. Each page also gets the usual `pages.created` and publish events. Watchers of the space get the usual published notices through the outbox, grouped as 9.5.** | Reuses what creating and publishing already do. |
| D20 | Encoding and bad files? | **UTF-8 only, a byte order mark removed. A file that isn't valid UTF-8, or whose content is over the 1 MB content limit, is listed in the preview and stops the import until removed.** | Clear, and nothing half-imported. |

### General

| ID | Question | Recommendation | Reason |
|---|---|---|---|
| D21 | New permissions? | **None. Export uses `page.export`, import the create rule.** | Both already exist. |
| D22 | Packages? | **`pdfmake` 0.3.15, `fflate` 0.8.3 (ZIP), `mdast-util-from-markdown` 2.1.0, `mdast-util-gfm` 3.1.0, `micromark-extension-gfm` 3.0.0, all MIT. Every package they bring in is checked for its license and `npm audit --omit=dev` before installing. Noto fonts (OFL-1.1) are added as files with their license.** | Free, compatible with AGPL-3.0, and widely used. |
| D23 | Speed? | **On the Phase 11 data set: a 500-page tree to Markdown within 15 seconds and to PDF within 60 seconds, and importing a 500-page ZIP within 60 seconds.** | Measured, so slow parts are known before Phase 18. |
| D24 | Screens? | **An Export menu on a page (this page, or with pages below; PDF or Markdown; paper size). "Import Markdown" on the space home and on a page, with the preview. Plain styling until Phase 16.** | The Phase 16 look-and-feel decision. |
| D25 | Long imports and exports hold the web process's one thread, so everyone else's requests wait. How should they run? (Added 2026-11-28.) | **In a Piscina pool of up to 2 worker threads (MIT) inside the web process. Workers read uploads and build and draw PDFs. They get and return only data, with no database, storage, configuration or permission check. A task is stopped after 60 seconds of running, and the person told. Reading an import counts toward D3's limit on work at once, for the preview too. Piscina is added to D22's packages.** | The web thread stays free, and a runaway file can be stopped. Still two processes (README 3). Alternatives considered: accepting it, a lower limit, a faster parser, background jobs, a third process. |

## Tables

None. No migration.

## Commands and queries

New in `src/modules/import-export/`: plan an export (pages, files and links the person may export), write Markdown, write PDF, read a ZIP safely, read Markdown into content, preview an import, import. New `src/workflows/import-pages.ts` for storing files and the one transaction. New route handlers for downloading an export and uploading an import. Changed: the editor's "Insert Markdown" (D13), the page and space screens, audit definitions.

## Security rules

- Every export filters through the permissions module (`page.export`), and joins the permission matrix. Hidden child pages, included pages from spaces without export permission, links to hidden pages and files of hidden pages never appear.
- Only published versions are exported.
- Imported content is validated by `parseContent` and never holds HTML. ZIP paths are only names to match; nothing is written to disk by path. Remote addresses are never fetched.
- Page titles, file names and content are never in audit, outbox payloads or logs.

## Out of scope

Whole-space export, Word import and export, Confluence import (Phase 20), backups (Phase 17), comment export, exports run in the background, Mermaid drawn in PDFs, fonts for other scripts (C2), the visual design (16).

## Tests

- **Unit:** Markdown out for every block, mark and macro; Markdown in for CommonMark and GFM cases, HTML as text, front matter and titles; file name safety and numbering; ZIP limits and the tree from paths; link rewriting both ways; title clash suggestions; the export page selection rules.
- **Integration:** export of a page and a tree for each kind of actor, with hidden and restricted child pages, never-published pages, included pages from spaces without export permission, links to hidden pages, files, archived and deleting spaces; PDF output parsed back to check its text and that hidden titles aren't in it; import of files and ZIPs with images, links, clashes, bad UTF-8, oversize and ZIP bombs, rollback releasing stored files, retries with the same key; export then import keeping the tree.
- **Permission matrix:** export and import for every kind of actor, including an organization admin without content access and an editor excluded by a restriction.
- **Browser:** export a page tree to Markdown and to PDF and check the files; import a ZIP, resolve a clash and see the pages published with their images.

## Validation checklist

- [ ] `npm ci`, lint, typecheck, build, `npm audit --omit=dev`, and licenses of every new package
- [ ] Unit and integration tests, in PowerShell
- [ ] Browser tests, with `next dev` and against the production build
- [ ] `db:generate` reports no changes
- [ ] Every operation is in the permission matrix and every page states its access
- [ ] Important rules broken on purpose are caught by tests
- [ ] Measured: D23
- [ ] No page content, titles or file names in audit, outbox or logs, and no secret in the repository
- [ ] CI passes after a push, otherwise reported as not run

## Required Phase Completion Report

`docs/Phase-15-Completion-Report.md`, with the same sections as before.
