# Phase 11 Completion Report

**Status: built, awaiting owner review.** The owner approved the changes and reported that CI passed on `28faae8`. This report adds the work done since then: two tests and a faster search query.

## Summary

People search what they can view (8.1 to 8.3, 8.6), find pages and spaces with Ctrl+K (8.4), label pages, and keep private favorites and recent items (8.5). C1 to C4 and D1 to D24 were built as approved, apart from the differences below.

## Environment

Node 26.13.0, PostgreSQL 17 (`postgres:17-alpine`), Versity S3 Gateway 1.11.0 for tests, Windows 11, Chromium. No packages were added.

## Policies

- Who may see a search row is decided in one place, `visibleEntries` in `src/modules/search/search.ts`. It uses the page engine (`pageAccess`), the comment rule from `modules/comments/visible.ts` and the file rule from `permissions/file-access.ts`, written out in SQL. Results and author choices both use it.
- Rows hold published text only: the current version of a published page, comments and filenames (D4). Never-published pages, drafts and removed versions are never searched. Trash, deleted comments, threads on the draft and files only the draft uses are checked when searching, not when rows are written. So restoring something brings it back, and nothing hidden is found if a row was left behind.
- Labels change with `page.edit`. Favorites and recent items need `page.view` or `space.view`, and their lists show only what the person can still view. A hidden or missing page answers "Not found or no access" everywhere.
- Label suggestions and label pages count only pages the person can view (D15). An organization admin finds nothing without content access.
- Search words, filters and quick-find text aren't logged, audited or put in the outbox (D21). The language change is audited with the language only.
- Excerpts come from `ts_headline` with private-use marker characters, which indexed text can't contain. They are split into parts and drawn by React as text (D9).

## Differences from the plan

- **Ranking uses `ts_rank`, not `ts_rank_cd` (D6).** With 65,000 matching rows, `ts_rank_cd` took 2.0 seconds and `ts_rank` 33 ms. Title matches still come first, then the weighted rank, then the newest.
- **A title match is found from the stored vector.** It is a match among the words with weight A, which only the title has, so no title is parsed while searching.
- **Mentioned people are found by their current name (D2).** Rows record whom they name (`named_user_ids`, not in the plan's table list). They are rebuilt when a person's name changes or they are anonymized, so an old name is never found. Comments include mentioned names too.
- **File rows hold the filename only.** Who uploaded a version, and whether the reader may see it, are checked when searching. A file's date is when its record last changed, which includes uploads that only the draft uses.
- **The label filter applies to the page a row belongs to.** Comments and files on pages with every chosen label match too, as well as the pages.
- **Changing the language doesn't change the settings form's version,** so it doesn't make that form out of date.
- **Labels are kept once made.** Unused ones are never suggested, because suggestions count only pages the person can view.
- **The header keeps "Notifications" as its own navigation,** beside the new search box, Quick find, Favorites and Recent. Six lines of existing browser tests now match button names exactly ("Find", "Save"), because "Quick find" and "Save search language" also contain those words.
- **Search addresses hold the words typed** (`/search?q=…`), as a normal search form does. The app never logs them. `next dev` prints each request address in its terminal; `next start` doesn't. A reverse proxy in front of the server may log them, which the installation guide in Phase 19 should mention.

## Incidents

- **A broken file was committed and pushed.** To check that tests catch broken rules, a script of mine edited one file at a time and restored it after each run. One of its patterns contained `${...}`, which PowerShell read as a variable, so the script filled `search.ts` with stray `search_entries` text for one run. The owner's commit `c3915a0` captured the file in that state. `798509a` and `28faae8` (by the owner) restored it, and `28faae8` matches the corrected working copy exactly. The script now uses patterns PowerShell can't change, and the six breaks it got wrong were repeated (see Validation).
- **A PowerShell rewrite of `search.ts` turned "…" into "â€¦"** in the excerpt separator. Found by a search for such characters across the repository, and fixed. No other file was affected.
- **The development database wasn't migrated.** The owner's `npm run dev` failed on the missing `favorites` table. I ran `npm run db:migrate` and `npm run search:reindex` on it, which made 2 page rows and 2 file rows. The tests use their own database, so they couldn't catch this.

## Migrations

`0016_finding.sql`, generated: `search_entries` with GIN indexes on its vector and on `named_user_ids`, `labels`, `page_labels`, `favorites`, `recent_items`, and `organizations.search_language` (`english` or `simple`). No custom SQL. Applied to the test database from empty, and over the development database's Phase 10 data, followed by `npm run search:reindex`.

## Validation results

| Check | Result |
|---|---|
| Lint, typecheck, build | Pass |
| `npm audit --omit=dev` | 0 vulnerabilities |
| `db:generate` | No changes |
| Permission matrix | 16 operations in 25 cases, for 10 kinds of actor: 250 checks. Plus, for each person: what search, quick find, label suggestions, label pages, favorites, recent items and author choices show of a restricted page's text, comments, files and labels; that recording a visit never fails and records only what they may view; and that hidden and missing pages give the same error. 261 tests. Fails if an operation is added without an entry |
| Every page states its access | The four new screens are in the check over every screen, which passes |
| Rules broken on purpose | 21 breaks, all caught. The first run caught 15. Of the other 6, 4 were applied wrongly by my script (above) and caught once repeated. 2 showed missing tests: a comment on a never-published page, and a deleted comment whose row was left behind. Both tests were added, and both breaks are now caught |
| Measured: 10,000 pages (1,000 restricted), 50,000 comments, 5,000 files, 20 spaces, on this computer | Searching a rare word 90 ms, a word in every row 227 ms (screen 5: 233 ms), with filters 201 ms, quick find 73 ms, recent items 14 ms (medians of 5). Under the 500 ms of D24. `search:reindex` took 573 s for the 65,000 rows |
| No search words, page content or address in audit, outbox or logs | Pass, tested for audit. The app's logger has no field that could hold them |
| `POSTGRES_PASSWORD` and `APP_SECRET` in any file git would add | Not found |
| CI | Pass on `28faae8`, as reported by the owner. The faster query and two tests since then aren't pushed |

## Tests executed

| Suite | Result |
|---|---|
| Unit | 506 passed |
| Integration | 3,622 passed, 1 skipped (real ClamAV) |
| Browser, `next dev` | 74 passed, then 2 failed and 16 not run (below). On a rerun of those two files, all 19 passed |
| Browser, production build (CI mode) | 92 passed. After the faster query, the 6 search tests again: 6 passed |

Tests ran in PowerShell. The first full integration run failed 1 test, the list of tables, which needed the new ones.

Under `next dev`, two browser tests failed in the full run:
- The check over every screen needed the four new screens.
- Opening the editor for the first time took over 15 seconds, as in Phase 10. It passed when run again. The same happened once more to the first search test under `next dev` after the faster query, so those tests were run against the production build instead, where all passed.

The new browser tests needed fixes to the tests themselves: Ctrl+K pressed before a screen's script had loaded, the labels field being a combobox, Next's own `alert` region, and a radio button found by a pattern anchored to its label's start, which didn't match.

The browser logged one `Cannot read properties of null (reading 'commands')` from the editor toolbar during a comments test, which passed. This phase didn't change the toolbar. Not investigated.

## Not tested

- Screen readers, browsers other than Chromium, and real phones. Quick find was tested with the keyboard alone, and its results are announced through a `status` region.
- Search through a reverse proxy, or its logs.
- Changing the language while another person publishes at the same moment. Both take the organization row's lock, so one waits for the other, by design.

## Files changed

`src/modules/search/` (new), `src/app/search/`, `src/app/labels/`, `src/app/favorites/`, `src/app/recent/` (new), `src/components/` (header, quick find, labels, author picker, excerpts, lists), `src/db/schema/finding.ts` (new), `src/db/schema/organizations.ts`, `src/cli/reindex-search.ts` (new), the commands that change what search holds in `src/modules/pages/`, `comments/`, `files/`, `versions/`, `auth/` and `organization/`, `src/http/`, `drizzle/migrations/`, `tests/`, `README.md` and `CLAUDE.md` (the reindex command), `package.json` (`search:reindex`), and the Phase 11 plan.

## Risks

- **Rebuilding search is slow for large installations:** 573 s for 65,000 rows here. It runs once after upgrading, and in batches, so the app stays usable meanwhile.
- **A search for a very common word ranks every match.** 65,000 rows took 227 ms. Far more content would make it slower.
- **Search words in addresses** may reach a reverse proxy's logs (above).

## Remaining issues

- Choosing a suggested label replaces everything typed in the labels box, so several labels with suggestions are added one at a time. Several typed together still work.
- Verified and Outdated in filters and ranking wait for Phase 13 (C1), and the label macros for Phase 12 (C3).

## Next-phase readiness

Phase 12 (templates and macros) can list pages by label from `page_labels` through the page engine, as `listLabelPages` does. Phase 13 adds the verified filter and changes `ranking` in `search.ts`, and shows favorites and recent items on home. Stopping here for owner review.
