# Phase 12 Completion Report

**Status: approved by the owner, 2026-11-26. Committed in `0e2388e`; GitHub Actions passed.**

## Summary

Space, SBU and organization admins make page templates (11.1). Six original starter templates are offered in every space (11.2). A page made from a template is a copy, which later changes to the template don't touch (11.3). Pages can hold six macros: table of contents, child pages, include page, pages by label, recently updated and file list. Each shows only what the reader can view (11.4). C1 to C3 and D1 to D23 were built as approved, apart from the differences below.

## Environment

Node 26.13.0, PostgreSQL 17 (`postgres:17-alpine`), Versity S3 Gateway 1.11.0 for tests, Windows 11, Chromium. No packages were added. The template editor's undo uses `prosemirror-history` through `@tiptap/pm`, which was already a dependency.

## Policies

- **Macro results are worked out for each reader whenever a page is read, and never stored** (D3). `resolveMacros` in `src/modules/pages/macros.ts` works out what the reader can view once per page view, through the page engine (`pageAccess`). Every list then filters by that. An include checks the included page with `getPagePermissions`. The file list uses the file rule (`readableVersions`) as a reader of the published page would, so files that only the draft uses never appear, even for editors.
- **Only published pages appear in macros.** Pages never published, pages in the trash and pages the reader can't view are left out. A page hidden from the reader hides its children in Child pages, as in the tree.
- **Include page** (D7) shows the current published version of a page the reader can view. A missing, hidden, trashed or never-published page all show "Not found or no access". An include inside an included page shows as a link. A page can't include itself. Macros inside an included page act for that page. Inline comment highlights aren't shown.
- **Macro results never enter search rows, notifications, the outbox, audit or logs** (C3). A page's search text holds only its own words, which a test checks.
- **Drafts, discarded drafts and comparisons show macros by their settings**, such as "Child pages: 2 levels" (D4, D11). An old version shows macros with current results, under a note saying so (C2).
- **Templates are managed with `templates.manage` (organization admins), `sbu.manage-templates` (SBU admins only) and `space.manage-templates`** (D14). The last comes with `space.administer`, so owners of personal spaces have it, and it isn't held in an archived space. All three checks are in `src/modules/permissions/template-access.ts`. A template outside the person's scopes gives "Not found or no access", the same as a missing one.
- **Making a page from a template needs edit permission in the space**, as making a page there does. It offers that space's templates, its SBU's, the organization's and the starters not hidden (D15). A template from anywhere else is not found.
- **Template content is checked by the page parser on the server, and may hold no files, images or inline comment threads** (D16). Saving a page as a template copies its published version, leaving files out (each becomes an empty paragraph) along with comment highlights, and says how many files were left out (D17).
- **A template can be saved by one person at a time.** A save made from an older copy is refused with a conflict.
- **Audit records the scope, the source and the template's ID, never its name, description or content.** A page made from a template records the template's ID or the starter's key.

## Differences from the plan

- **Audit records no template names (D20).** The plan said "the scope and name". The audit rules allow only IDs and small values, never names or titles. So entries record the scope, the source (blank, starter or page) and the template's ID.
- **Starter templates are hidden or offered on `/admin/templates`, not `/admin/settings` (D18).** They are listed there with the organization's own templates. The settings page links to it.
- **The template editor can't add mentions, task assignees, page links or images.** Finding people and listing pages both depend on a page, and a template has none. Images are refused anyway (D16). Mentions and page links that come from a saved page are kept. Mentions show as "@" without a name in the template editor, and with the name on pages made from it.
- **Access is worked out once per page view (D12).** The first version checked access separately for each macro, and a page with 20 macros took 1.9 seconds. It now works out what the reader can view once, as a list that each query filters by. It checks an include in its own space only. Identical macros on one page share a result.
- **Template content may hold any https embed.** Only when a page is made from the template are embeds checked against the allowed sites. Those not allowed become links, as when copying a page.
- **"Save as template" is shown on every published page.** The screen lists only the places whose templates the person manages, and says so if there are none.
- **Child pages lists up to 200 pages, nearest levels first.** Past that, deeper levels are cut before nearer ones.
- **The include chooser finds pages by title through quick find**, so it can offer a page that was never published. That page shows "Not found or no access" until it is published.
- **`resolveLinks` and the rest of reference resolution moved to `src/modules/pages/references.ts`**, so pages, macros and included pages use the same code without a circular import. `pages.ts` still exports `resolveLinks`.

## Incidents

- **The editor crashed in the production build.** The slash menu's list read the macro keywords before they were declared. It was found by the first browser test, on the template editor, and would have broken the page editor too. The declaration now comes first, and a unit test loads the menus, so this kind of mistake fails without a browser.
- **The first faster version of the macros was slower: 17 seconds.** Filtering by `= any(array)` makes PostgreSQL search the 10,000-item list for every row. A subquery over `unnest` lets it build a hash, and that version is the one measured below.
- **One rule broken on purpose wasn't caught at first:** child pages without the access filter on deeper levels. No test had a restricted page below a visible child. One was added to the permission matrix, and the break is now caught.
- **A Phase 11 test fails at random:** `search.test.ts`, "rebuilds every row in the new language". It searches for a random 12-letter word with an "s" added. When the word already ends in "s", English stemming keeps the doubled "ss", so the search misses. It failed in 4 of the 9 runs here that included it, more often than a final "s" alone explains, so other endings probably stem differently too. In the one run I logged, the word was "gsawtstjmiqs". This phase doesn't change search. I added temporary logging to find the cause and removed it. The file matches the committed version. I didn't change the test, because it belongs to Phase 11. A fixed real word instead of a random one would fix it.
- **Temporary debugging** in `search.test.ts` and `templates.spec.ts` was removed, and both files were checked afterwards. The only lasting change to `search.test.ts` is the reindex test's time limit (Tests executed).

## Migrations

`0017_templates.sql`, generated and reviewed. It adds the `templates` table, with checks on scope, name and description and that the scope matches which of the SBU or space is set, a case-blind unique name in each scope, and indexes on the SBU and space. It also adds `organizations.hidden_starter_templates` (text array, empty by default). No custom SQL. Applied to the test database from empty, and over the development database's Phase 11 data: 18 migrations applied, its 2 pages intact, no templates, no hidden starters.

Content schema version 5 adds the six macro nodes. Version 4's parser is frozen as `content-v4.ts`, with its hash checked by a unit test.

## Validation results

| Check | Result |
|---|---|
| `npm ci`, lint, typecheck, build | Pass |
| `npm audit --omit=dev` | 0 vulnerabilities. The full audit shows the 4 moderate development findings of DEV-001 |
| `db:generate` | No changes |
| Permission matrix | `template-matrix.test.ts`: 22 operations for 11 kinds of actor, 242 checks (250 tests in all), plus what each macro shows each person who can view the page, an organization admin without content access, and hidden and missing templates giving the same error. It fails if an operation is added without an entry. `page-matrix.test.ts` adds making a page from a template and `getPageTitles` |
| Every page states its access | The five new screens are in the check over every screen, which passes |
| Rules broken on purpose | 19 breaks, all caught after one test was added (see Incidents). The script changed one file at a time with exact text, checked each change applied, and restored and checked the file afterwards |
| Measured: a page with 20 different macros (5 includes, 3 child pages, 4 pages by label and 4 recently updated across all spaces, 2 tables of contents, 2 file lists) on 10,000 pages in 20 spaces, 1,000 of them restricted | Median of 5: 446, 459 and 485 ms in three runs, under the 500 ms of D12. One timing in one run reached 514 ms. A plain page: 65 to 78 ms. Alone: 5 includes 154 ms, 3 child pages 107 ms, 1 list across all spaces about 130 ms, 4 such lists about 240 ms, 2 file lists 68 ms |
| No page or template content in audit, outbox or logs | Pass, tested for audit (D20). Macro results aren't written anywhere |
| `POSTGRES_PASSWORD` and `APP_SECRET` in any file git would add | Not found |
| CI | GitHub Actions passed on `0e2388e`, as reported by the owner |

## Tests executed

| Suite | Result |
|---|---|
| Unit | 546 passed |
| Integration | 3,913 passed, 1 skipped (real ClamAV), on the third full run. See below |
| Browser, production build (CI mode) | 97 passed |
| Browser, `next dev` | 90 passed, then 1 failed and 6 not run (below). A rerun of that file: all 8 passed |

Tests ran in PowerShell.

The first full integration run failed 3 tests. Two needed updating for this phase: the list of tables and a check of the schema version. The third was the Phase 11 search test that fails at random (Incidents). The second full run failed that search test again. It also failed the reindex test, which hit its 20-second limit: it rebuilds search twice for everything earlier test files made, and that run was 75% slower than the first. Its time varied from 3.5 to 8.9 seconds otherwise. Another test in that file already had a longer limit, so I gave this one 120 seconds. The third full run passed.

Under `next dev`, `versions.spec.ts` failed once: `Change 1 of 3` didn't appear after pressing Next change. That passed on the production build with the same code, and the rerun of the file passed, so it was most likely the slow first compile of `next dev`, which Phase 11 saw too. This phase changed how compare shows macros, but not that test's page. The browser logged `Cannot read properties of null (reading 'commands')` from the editor toolbar, as in Phase 11. It wasn't investigated.

## Not tested

- Screen readers, browsers other than Chromium, and real phones.
- Two people saving one template at the same moment in browsers. The conflict is tested in integration.
- Export of pages with macros, which is Phase 15.

## Files changed

`src/modules/templates/` (new), `src/modules/permissions/template-access.ts` (new), `src/modules/pages/` (`content.ts`, `content-v4.ts` new, `content-options.ts`, `editor-extensions.ts`, `macros.ts` new, `macro-rules.ts` new, `references.ts` new, `pages.ts`, `discarded-drafts.ts`, `schema-version.ts`), `src/modules/versions/` (compare, versions), `src/modules/permissions/` (organization, SBU and space permissions), `src/modules/auditing/audit-event-definitions.ts`, `src/db/schema/templates.ts` (new), `src/db/schema/organizations.ts`, `src/components/` (page content, template editor, list and field, editor context bar, macro controls, insert items, suggestions), `src/app/` (five new screens, the template actions, and the space, SBU, page, history, compare, home and settings screens), `src/http/`, `drizzle/migrations/`, `tests/`, and the Phase 12 plan.

## Risks

- **A page with many macros nears the time limit.** 20 macros on 10,000 pages took about 450 to 490 ms. Each list across all spaces adds about 35 ms. More content, or more macros on a page, would pass 500 ms. Working out access once more efficiently, for example into a temporary table, is the next step if needed.
- **An included page changes the host page without a new version of it** (C2, accepted). History says so.
- **Templates refer to their space and SBU.** Deleting a space or an SBU, in Phase 14, must delete or move their templates first.

## Remaining issues

- The Phase 11 search test that failed at random (see Incidents) was fixed after approval, on 2026-11-27, with the owner's agreement. It now uses the real word "lanterns" and checks only its own page. It passed 10 of 10 runs alone, and in a full integration run: 3,913 passed, 1 skipped.
- Saving a template reloads its editor, which clears undo.
- Mentions in the template editor show as "@" without names.

## Next-phase readiness

Phase 13 (verification, tasks, home and profiles) can show favorites, recent items and drafts on home, and add the verified filter and ranking to search, as planned in Phase 11. Phase 14 must handle templates when deleting spaces and SBUs, and carry macros when moving pages, which needs no change since macros refer to pages by ID.
