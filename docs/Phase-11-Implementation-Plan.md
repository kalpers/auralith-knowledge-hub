# Phase 11: Search, Labels, Favorites and Recent Implementation Plan

**Status: approved by the owner, 2026-11-26. C1 to C4 and D1 to D24 as recommended.**

## Purpose

People find what they can view: full-text search with filters (8.1 to 8.3, 8.6), Ctrl+K quick find (8.4), shared labels on pages, and private favorites and recent items (8.5).

## Starting state, checked 2026-11-26

- Phase 10 is accepted, and the owner reports that CI passed. The working tree is clean at `5debe27`.
- Nothing for search exists yet: no search text, `tsvector`, labels, favorites or recent tables, and no `search` module. `README.md` 4 already expects publishing to write search text in the publish transaction.
- Page access is defined once, as SQL, by `pageAccess` in `src/modules/permissions/page-access.ts`. Lists and notices filter through it. Who can read a comment is decided in `src/modules/comments/visible.ts`. Who can see a file version (`visible_to_readers`) is decided in the files module.
- Content is at schema version 4, and older versions have frozen parsers. Each comment body has its own schema version.
- Spaces belong to an SBU (`sbu_id`), or to one person when they are personal spaces. Spaces are `active` or `archived`.
- Organization settings use `organization.manage-settings` on `/admin/settings`.
- Verified and Outdated tags (2.9, 2.14) don't exist. They come in Phase 13.
- The last migration is `0015_comments.sql`.

## Conflicts needing a decision

| ID | Conflict | Recommendation | Reason |
|---|---|---|---|
| C1 | 8.2 asks for a verified-status filter, and 8.3 says Verified pages rise and Outdated ones sink. Verification is Phase 13, and CLAUDE.md forbids building later phases, even as placeholder columns. | **Leave both out of Phase 11. Phase 13 adds the filter and the ranking rule, with tests, when it adds verification. Ranking is written as one function so Phase 13 changes it in one place.** | Nothing can be verified yet, so a filter would always be empty. |
| C2 | 8.1 says search covers "published content", but a page that was never published has no version. The tree already shows those pages to people who can edit them. | **Full-text search covers published pages only. Quick find (8.4), which matches titles, shows whatever the tree shows, including unpublished pages for people who can edit them.** | Readers never see drafts (`README.md` 4). The tree already reveals those titles to editors. |
| C3 | 11.4 lists "pages by label" and a labels list as macros. They use labels from this phase. | **Build labels, and a page listing each label, now. The macros wait for Phase 12.** | The Roadmap gives macros to Phase 12. |
| C4 | Searching text inside files is listed as Later in area 7, and 8.1 covers filenames. | **Filenames only.** | As approved. |

## Decisions for the owner

| ID | Question | Recommendation | Reason |
|---|---|---|---|
| D1 | How is search stored? | **One `search_entries` table, with a row per published page, comment and file. Each row holds its page, space, kind, title, plain text, a weighted `tsvector` (title A, labels B, text C), author IDs and the time it changed. It is written in the same transaction as each change that alters it.** GIN index on the vector. | One query ranks and filters every kind. `README.md` 4 asks for search text written in the publish transaction. |
| D2 | What does each kind hold? | **Page: the current version's title and text, with mentions and page links as their shown names, and its labels. Comment: the comment's plain text, under its page title. File: the filename.** Code blocks are included. Diagram source and embed addresses are not. | 8.1. The text people read. |
| D3 | Who sees a result? | **A page through `pageAccess` (`page.view`). A comment under `comments/visible.ts`, so readers never find inline threads started on the draft (6.7). A file under the files module's rule, so readers never find files that only the draft uses.** No row is ever shown or counted without that check. | `README.md` 6. Each rule already has one definition, and search reuses it. |
| D4 | What is never searchable? | **Drafts, removed versions (5.5), trashed pages and files, deleted comments, and pages in no space the person can view.** Removing a version or restoring an old one rebuilds the page's row. | `README.md` 4: search uses versions, never the draft. |
| D5 | Query syntax? | **`websearch_to_tsquery`: words, "quoted phrases", `or`, and `-word`. Up to 200 characters. A blank query lists nothing.** | Standard PostgreSQL. It accepts any typed input without errors. |
| D6 | Ranking (8.3)? | **Rows whose title matches come first, then `ts_rank_cd` with the weights in D1, then newest first.** Verified and Outdated adjustments come with Phase 13 (C1). | 8.3. |
| D7 | Filters (8.2)? | **SBU, space, author, label, date changed (past day, week, month or year, or a range) and type (page, comment, file). Several labels match pages that have all of them. Author means a page's publishers and contributors in any remaining version, a comment's writer, or a file's uploaders.** The choices offered list only SBUs, spaces and labels the person can see. | 8.2, without verified (C1). |
| D8 | Archived spaces? | **Left out by default, with an "Include archived spaces" choice. Results from them are marked Archived.** | They still matter, but they shouldn't crowd current results. |
| D9 | What does a result show? | **Title, space, kind, the time it changed, labels for pages, and an excerpt of up to 200 characters with matched words highlighted. The excerpt comes from `ts_headline` with marker characters, which are split out and drawn by React, never as HTML.** 20 results a screen, with Next and Previous. | No raw HTML (`README.md` 4). The text is already published, so an excerpt shows nothing new. |
| D10 | Language (8.6)? | **An organization setting: English (stemming, the default) or exact words (PostgreSQL's `simple`), for any other language. Changing it rebuilds every row's vector from the stored text in one transaction, and is audited.** Admins only, with `organization.manage-settings`. | 8.6. At 100 users a full rebuild takes seconds. |
| D11 | Rows for existing content? | **A `search:reindex` command builds every row from the current versions, comments and files. It is safe to run again. The migration doesn't parse content, so the command is run once after it, and the README setup says so.** | Content is parsed in TypeScript by its versioned parsers. The SQL migration can't use them. |
| D12 | Quick find (8.4)? | **Ctrl+K, or Cmd+K on a Mac, and a search button in the header, open a dialog. With nothing typed, it shows the person's recent items. Typing matches page titles and space names by words and their starts, using the organization language, five of each, then "Search for ..." to open full search.** Keyboard only works, and screen readers are told of each result. | 8.4. |
| D13 | Labels? | **Lowercase, from 1 to 50 letters, digits, `-` or `_`, in any language, with no spaces. Up to 50 a page. Shared by the whole organization (8.5).** | The usual shape of labels. A label without spaces is easy to type and to search. |
| D14 | Who changes labels? | **Anyone who can edit the page (`page.edit`). They are shown on the page to anyone who can view it. Not audited, no notifications, no version.** | Labels describe the page, as editing does. A version would add a history entry for each label. |
| D15 | Label suggestions? | **While typing, suggest labels on pages the person can view, most used first.** A label used only on hidden pages is never suggested or listed. | A label name can reveal a hidden page's subject. |
| D16 | Label pages? | **`/labels/<name>` lists the pages with that label that the person can view, newest first, with an SBU and space filter.** | 8.1 and 8.5. The macros wait for Phase 12 (C3). |
| D17 | Favorites? | **A star on pages and spaces adds them to the person's favorites, private to them. Listed at `/favorites`, newest first, only those they can still view. Up to 500.** A trashed page drops out of the list and comes back when restored. Home shows them in Phase 13 (12.1). | 8.5. |
| D18 | Recent items? | **Opening a page, its editor or a space records it for that person, once per item, with the time. Publishing records it too. The newest 100 are kept. Listed at `/recent`, filtered by current access.** Private. Not audited. | 8.4, 8.5. Phase 13 shows them on home. |
| D19 | Is recording a view a write on a read? | **Yes, one upsert after the page is authorized, after anything else the request does. A failure is logged and doesn't stop the page from showing.** | Recent items need it. It holds no content. |
| D20 | Copy, trash, purge and moves? | **A copied page keeps its labels and gets its own search row once published. Favorites and recent items are not copied. Trash hides all of these, and restoring brings them back. Purging deletes them.** Moves between spaces are Phase 14. | 2.5, 2.7, 2.13. |
| D21 | Logging? | **Search text, filters and quick-find text are never logged or audited.** | They can hold sensitive words. |
| D22 | Package? | **None.** | PostgreSQL full-text search is built in (`README.md` 2). |
| D23 | Where on screen? | **A search box in the header on every signed-in page, opening `/search`. Labels under the page title, with an edit control for editors. Stars beside page and space titles. Plain styling until Phase 16.** | The Phase 16 look-and-feel decision. |
| D24 | Limits on cost? | **Each search works out access once, then filters. Measured with 10,000 pages, 50,000 comments and 5,000 files; it must answer within 500 ms for a typical person.** Rate limits wait for Phase 17. | 10 to 100 users. |

## Tables

| Table | Change |
|---|---|
| `search_entries` | New: kind (`page`, `comment`, `file`), page, space, comment or file, title, text, label text, `tsvector`, author IDs, changed at. Unique per item. GIN index on the vector |
| `labels` | New: name, unique in the organization |
| `page_labels` | New: page, label, added by, added at. Unique per page and label |
| `favorites` | New: person, a page or a space, added at. Unique per person and item |
| `recent_items` | New: person, a page or a space, last opened at. Unique per person and item |
| `organizations` | Adds `search_language` (`english` or `simple`, default `english`) |

One generated migration. Custom SQL only if Drizzle can't express the GIN index on `tsvector`, made with `drizzle-kit generate --custom`. None of these tables decides access.

## Commands and queries

New: search, quick find, add and remove a label, suggest labels, list a label's pages, add and remove a favorite, list favorites, record a recent item, list recent items, set the search language, and the `search:reindex` command. Changed: publish, restore, remove a version, copy, trash, restore from trash, purge, file upload, rename and trash, comment add, edit and delete, and the page, space, settings and header screens.

## Screens

`/search` with filters, the quick-find dialog, labels on pages, `/labels/<name>`, `/favorites`, `/recent`, stars on pages and spaces, and the language setting in `/admin/settings`. Plain styling until Phase 16.

## Security rules

- Every new list, search, count and suggestion filters by what the reader can view, through `pageAccess`, `comments/visible.ts` and the files rule. Each joins the permission matrix test.
- A hidden or missing page gives the same answer to labels, favorites and recent items. A favorite or recent item on a hidden page simply isn't listed.
- Labelling goes through `requirePagePermission(..., "page.edit")`.
- Search rows hold published text only, never draft text.
- Excerpts are drawn without HTML.
- Search text, filters and quick-find text are never logged, audited or put in the outbox.

## Out of scope

Verified filter and ranking (Phase 13, C1), label macros (12), home (13), moves between spaces (14), search inside files (Later), saved searches (Later), the visual design (16), rate limits (17).

## Tests

- **Unit:** plain text from each content schema version and comment version; label rules; query parsing of hostile input; excerpt splitting; ranking order.
- **Integration:** each change that alters a search row, in the same transaction and rolled back with it; D3 and D4 for every kind of reader, including draft threads, draft-only files, removed versions, trash and restrictions on ancestors; filters and archived spaces; changing the language; `search:reindex` matching what the commands build; labels, suggestions and label pages; favorites and recent items with access lost.
- **Permission matrix:** search, quick find, label suggestions, label pages, favorites and recent items for every kind of actor, including an admin excluded by a restriction.
- **Browser:** a reader finds a published page by a word in it, but not by a word only in the draft; restricting a child page removes it from search and quick find; Ctrl+K with the keyboard only; adding labels and following one; starring a page; recent items; the language setting.

## Validation checklist

- [ ] `npm ci`, lint, typecheck, build, `npm audit --omit=dev`
- [ ] Unit and integration tests, in PowerShell
- [ ] Browser tests, with `next dev` and against the production build
- [ ] `db:generate` reports no changes; the migration reviewed and applied over Phase 10 data, then `search:reindex`
- [ ] Every operation is in the permission matrix and every page states its access
- [ ] Important rules broken on purpose are caught by tests
- [ ] Measured: search and quick find with 10,000 pages, 50,000 comments and 5,000 files (D24)
- [ ] No search text, page content or address in audit, outbox or logs, and no secret in the repository
- [ ] CI passes after a push, otherwise reported as not run

## Required Phase Completion Report

`docs/Phase-11-Completion-Report.md`, with the same sections as before.
