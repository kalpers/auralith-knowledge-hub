# Phase 15 Completion Report

**Status: waiting for owner review.**

## Summary

A person with export permission exports a page, or a page and every page below it, as PDF or Markdown, and gets only published versions of pages they may export (14.1). A person who may create pages imports Markdown files or a ZIP of them as a tree of new pages, published or as drafts, with their pictures and files, after a preview that shows title clashes (14.2). C1, C2 and D1 to D24 (with D1a) were built as approved, apart from the differences below. All three speed goals were met (D23).

## Environment

Node 26.13.0, PostgreSQL 17 (`postgres:17-alpine`), Versity S3 Gateway 1.11.0 for tests, Windows 11, Chromium. New packages: `pdfmake` 0.3.15, `fflate` 0.8.3, `mdast-util-from-markdown` 2.1.0, `mdast-util-gfm` 3.1.0 and `micromark-extension-gfm` 3.0.0, with 63 packages they bring in. All are MIT apart from `sax` (Blue Oak 1.0.0, a permissive license compatible with AGPL-3.0). The Noto Sans and Noto Sans Mono fonts (SIL Open Font License 1.1) are in `assets/fonts/` with their license.

## Policies

- **Export** (`src/modules/import-export/exports.ts`) needs `page.export` on the page chosen. A tree takes every page below it that the person may export and that has been published. A page they can't view hides everything below it. A page never published is left out, and its published pages below move up a level (D2). Hidden, missing and deleting pages give the same "Not found or no access". Archived spaces export, as before.
- **Included pages (C1).** An included page's content is in the export only if the person may export it too. Otherwise the export says "This included page isn't part of the export" with a link. Page lists from macros show titles and links, as on screen.
- **Links (D8).** A link to a page in the same export leads to it: a relative `.md` path, or a place in the PDF. A link to another page the person may view is its full address in the app. Any other link keeps its text only.
- **Markdown out (D4, D5)** is GitHub-flavored. One page with no files is a `.md` file. Anything else is a ZIP, with `Title.md`, its pages below in `Title/`, and files in `files/` beside the page that shows them. Names have unsafe characters replaced and are numbered when they clash. Nothing is written as HTML, and text is escaped so it reads back as the same text.
- **PDF (D6, D7, C2)** is drawn by pdfmake from the content JSON, with no browser on the server. pdfmake is given fonts and pictures as bytes, and refuses every file path and address, so nothing in a page can make it read a file or fetch anything. PNG and JPEG pictures are drawn. Other files, SVG included, show as their name. Diagrams show their description and Mermaid source. A tree has a contents list and bookmarks. Text in scripts other than Latin, Greek and Cyrillic shows as empty boxes, which the export dialog says.
- **Import** (`src/workflows/import-pages.ts`) needs create permission where the pages go, as creating a page does, and isn't possible in an archived space. Markdown is read with CommonMark and GitHub's extensions. HTML stays as text. Pictures and files in the ZIP that pages refer to become files of those pages. Web addresses stay links and are never fetched. Links between imported files become links by page ID. Files are stored first, then one transaction makes, attaches and publishes everything, with an idempotency key. If anything fails, the stored files are released.
- **The editor's "Insert Markdown"** now uses the same reader as import (D13). The two existing tests of it pass unchanged.
- **At most 2 exports or imports run at once for one person, and 4 in all** (D3), counted in the one web process. Others are told "Too many exports or imports are running. Try again shortly." This is a new error code, `busy`.
- **Audit** records `pages.exported` (format, whether a tree, counts of pages and files) and `pages.imported` (space, counts, whether published), never titles, names or content. Each imported page also gets the usual `pages.created`, `pages.published` and `files.added` events.

## Differences from the plan

- **Two new import limits.** Reading Markdown takes longer than its length grows: 100 KB takes 0.6 seconds, 1 MB takes 18 seconds. So a Markdown file over 1 MB is marked "larger than a page can hold" without being read, and one import holds at most 20 MB of Markdown in all. Neither limit was in D18. A page can't hold more than 1 MB anyway.
- **Export is a POST**, not a download link, because it writes an audit row and uses a lot of CPU. The page screen sends it with a script and saves the file the answer holds.
- **The export audit row is written when the export is planned**, before files are read. An export that then fails, for example because storage can't be reached, is still recorded.
- **A damaged picture shows as its name in a PDF.** Each picture is drawn once on its own first, because one damaged picture would otherwise stop the whole document.
- **The file list macro** exports as links to the files' addresses in the app, which need sign-in. Its files aren't in the ZIP.
- **The import preview names every title that clashes.** TITLE-001's controls say a refused title reveals a hidden page "one guess at a time". A preview can test up to 500 titles at once. D15 approved showing clashes in a preview, so I built it. The owner reviewed this on 2026-11-28 and chose to keep the preview, and TITLE-001 in `docs/accepted-risks.md` now records it.
- **New helpers outside the plan's list.** `stored-files.ts` holds the parts of uploading that store bytes and attach them, which uploads and imports now share. `insertImportedPage` makes a page row and its draft in a transaction. `readerFileObjects` finds where the files readers see are stored. `dispositionName` became shared. Macro results for included pages now hold the page's ID. `src/types/pdfmake.d.ts` declares the parts of pdfmake used, as `tests/types/smtp-server.d.ts` does, instead of adding `@types/pdfmake`.

## Incidents

- **Reading Markdown was slower than expected.** A unit test with a 1.2 MB file timed out under the full suite's load. Measuring showed the parser library takes longer than the text grows (1 MB of ordinary Markdown: 18 seconds). That led to the two new import limits, and to reading each file once per request instead of twice (Differences).
- **Stored files were kept after a refused import.** The import marked its files as used as soon as it started making pages, so a title clash found inside the transaction left them behind. They are now marked used only after the transaction commits. An integration test found it and now covers it.
- **A damaged picture stopped a PDF.** The first integration test's hand-written PNG was corrupt, and pdfmake refused the whole document. Pictures are now each tried on their own (Differences), and a test covers a damaged one.
- **The Markdown writer made two mistakes** that its round-trip tests caught: it escaped a `|` in a table cell twice, which broke the table, and it left bold open across a space, which Markdown doesn't read as bold. `&amp;` and a line of `---` also needed escaping.
- **Two existing tests compared macro results exactly** and failed when included pages gained their ID. Their expectations were updated (`macros.test.ts`, `macro-rules.test.tsx`).
- **The first full integration run had the search matrix's setup time out** after 10 seconds, while I ran the production build at the same time. Run alone it passed, and the final full run passed.
- **The new browser test used the same SBU name and accounts as `moves.spec.ts`**, so the moves test's setup was refused in the shared database. It now has its own. Two locators were also fixed: the export menu's selects now have their own names, which also helps screen readers.
- **Under `next dev`, `versions.spec.ts` failed**: once at the compare test that fails at random, and on a rerun at the editor not opening within 15 seconds on first compile. Both runs show the editor's known `commands` error. The same tests pass against the production build.
- **Temporary scripts** (a speed test in `tests/integration/` and a few one-line checks) were run and deleted. `git status` shows no leftovers. No file got a byte order mark.

## Migrations

None. `db:generate` reports no changes.

## Validation results

| Check | Result |
|---|---|
| `npm ci`, lint, typecheck, build | Pass. `npm install` added the five approved packages; `npm ci` was not rerun separately |
| `npm audit --omit=dev` | 0 vulnerabilities |
| Licenses of new packages | All MIT, apart from `sax` (Blue Oak 1.0.0). Fonts under OFL-1.1 |
| `db:generate` | No changes |
| Permission matrix | `import-export-matrix.test.ts`: 11 operations for 14 kinds of actor, 159 tests in all. It fails if an exported function of the export, import and import workflow modules is added without an entry. It also checks that each person who may export gets only the pages they may view in a tree. `insertImportedPage` joined the page matrix's list of helpers |
| Every page states its access | `/spaces/[spaceId]/import` is in the check over every screen, which passes |
| Rules broken on purpose | 15 breaks, all caught: export with view only; a tree ignoring who may export; included pages ignoring export (C1); links to hidden pages kept; no export audit; no limit on exports at once; pdfmake allowed to fetch addresses; pdfmake allowed to read files; import with view only; no clash check; stored files kept after a failure; imported links keeping stand-ins; ZIP size limits unchecked; ZIP paths allowed to leave; unsafe links read from Markdown |
| Measured (D23), on 10,001 pages in 21 spaces with 1,000 restricted | Importing a 500-page ZIP with 49 pictures (9.2 MB), published: 40.4 s (goal 60 s). Exporting that tree as Markdown: 0.83 to 0.97 s (goal 15 s). As PDF: 4.7 to 5.0 s (goal 60 s). The background had no comments or files, unlike Phase 11's, which an export doesn't read |
| No page content, titles or file names in audit, outbox or logs | Pass, tested for `pages.exported`, `pages.imported`, the events of imported pages, and the outbox rows an import writes |
| Secrets in any file git would add | Not found (`POSTGRES_PASSWORD` and `APP_SECRET` checked) |
| CI | Not run. Nothing has been pushed |

## Tests executed

| Suite | Result |
|---|---|
| Unit | 595 passed |
| Integration | 4,652 passed, 1 skipped (real ClamAV), on the final full run after the last change to server code |
| Browser, production build (CI mode) | 109 passed, after the last change |
| Browser, `next dev` | 102 passed, 1 failed (the compare test) and 6 not run. A rerun of `versions.spec.ts` failed on the editor's first compile. `import-export.spec.ts` passed (3 of 3) after its last change |

Tests ran in PowerShell. New: `src/modules/import-export/import-export.test.ts` (unit, 25 tests), `tests/integration/import-export/import-export.test.ts` (20 tests) and `tests/integration/permissions/import-export-matrix.test.ts` (integration), `tests/e2e/import-export.spec.ts` (browser, 3 tests). Changed: the page matrix, macros, macro rules and accounts tests.

## Not tested

- An export larger than 500 pages is tested by count, with rows inserted directly. Importing more than 500 pages is tested only in the plan's unit tests.
- Export and import with S3 storage. They use the same storage calls as uploads and downloads, which the file tests cover on S3.
- Virus scanning on import. Imported files go through the same scanning as uploads.
- Screen readers, browsers other than Chromium, and real phones.

## Files changed

- `src/modules/import-export/` (new): `markdown-read.ts`, `markdown-write.ts`, `pdf-write.ts`, `pdf-render.ts`, `exports.ts`, `export-model.ts`, `imports.ts`, `import-plan.ts`, `zip.ts`, `names.ts`, `running.ts`, and the unit test.
- `src/workflows/import-pages.ts` (new).
- `src/modules/files/stored-files.ts` (new), `uploads.ts`, `page-files.ts`, `file-rules.ts`.
- `src/modules/pages/pages.ts` (`insertImportedPage`), `macros.ts` (IDs of included pages), and `src/modules/auditing/audit-event-definitions.ts`.
- `src/infrastructure/errors/app-error.ts` (`busy`).
- `src/app/api/pages/[pageId]/export/route.ts`, `src/app/api/imports/route.ts`, `src/app/api/imports/preview/route.ts`, `src/app/spaces/[spaceId]/import/page.tsx` (new), the page and space screens, `src/components/export-menu.tsx` and `import-form.tsx` (new), `src/components/editor/markdown.ts`, `src/http/import-export.ts` (new) and `page-data.ts`.
- `src/types/pdfmake.d.ts`, `assets/fonts/`, `next.config.ts`, `package.json`, `package-lock.json`.
- Tests: `tests/integration/import-export/import-export.test.ts`, `tests/integration/permissions/import-export-matrix.test.ts`, `tests/e2e/import-export.spec.ts`, `tests/helpers/pdf-text.ts` (new), and the page matrix, macros, macro rules and accounts tests.
- The Phase 15 plan, this report and `docs/accepted-risks.md` (TITLE-001).

## Risks

- **Long imports and exports hold up the web process.** Reading Markdown, unpacking a ZIP and drawing a PDF run on the web process's one thread. While a 500-page import is being read, or a large PDF drawn, other people's requests wait. The measured import spends about 40 seconds in all, part of it reading. Your options: accept it for 10 to 100 people; lower the page limits; or move the work to a worker thread, a contained change.
- **Uploads and exports are held in memory.** An import's files, up to 500 MB, are read into memory, and so is a PDF while it is drawn. A ZIP export streams.
- **Missing scripts in PDFs** (C2). Chinese, Japanese, Korean, Arabic and other scripts show as empty boxes. Markdown keeps them.
- **TITLE-001** now covers the import preview: an editor of a space can test up to 500 titles at once (approved 2026-11-28).

## Remaining issues

- The two new import limits were accepted by the owner on 2026-11-28, to be revisited if they prove unusable.
- From earlier phases: D28 for space copies, whether carrying out a space move should take an idempotency key, the `next dev` timeouts on first compiles, the SBUs-on-profile question from Phase 13, the `next dev` compare test that fails at random, and the editor's `commands` error.

## Next-phase readiness

Phase 16 (look and feel) can restyle the Export menu and the import screen, which use plain styling. The PDF has its own fixed styles in `pdf-write.ts`, which Phase 16 may want to match.
