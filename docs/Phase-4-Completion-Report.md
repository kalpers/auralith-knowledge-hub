# Phase 4 Completion Report

**Status: accepted by the owner. Committed and pushed to GitHub (`0f186b5`).**

## Summary

People can write, publish, arrange, copy, restrict, trash and restore pages, with a basic editor for one person at a time. Readers see published versions only. C1 to C6 and D1 to D22 were built as recommended, apart from the differences below.

## Environment

Node 26.13.0, PostgreSQL 17 (`postgres:17-alpine`), Windows 11. Added `@tiptap/core`, `react`, `pm` and `starter-kit` 3.35.0 (MIT).

## Policies

- Page access is one SQL definition, `src/modules/permissions/page-access.ts`, built on the space one and used for single checks, trees and lists.
- Hidden, missing and trashed pages give the same error, page and request answer.
- Moving, deleting, restoring and copying never widen who can view a page without a person choosing it.
- Content is checked on the server against schema version 1. Anything unknown is refused. It is rendered with React, with no raw HTML.
- Audit holds IDs only. Titles, notes and content are never audited or logged.

## Differences from the plan

- A page in the trash also keeps copies of the view restrictions it inherited, so restoring it can't expose it. They stay after restoring, and an editor can remove them.
- D8: space admins also see restrictions on pages they can view but not edit, with the title of those. 10.6 lets them remove these too.
- Creating a page below another needs edit on that page, as moving one there does.
- C5: the owner is asked only when the requester can already open the space. Otherwise only admins can help.
- A person can have at most 20 open access requests. More are ignored, with the same answer.
- Copies are limited to 500 pages at once, and long titles are shortened in "Copy of".
- A group deleted from a restriction leaves it excluding people, even everyone. Removing the restriction is then a choice someone makes.
- In an archived space, pages that were never published are hidden, because nobody can edit them.
- Publishing is refused when nothing changed.

## Bugs found and fixed

- Clicking a toolbar button took focus from the text, so fast typing was lost.
- Page checks scanned every space. They now cover one space.

## Migrations

`0004_pages` adds seven tables and two notice kinds. `0005_page-versions-append-only` is custom SQL: triggers refuse changes to versions, except deletion of one page's versions while that page is purged. Both were reviewed and applied over Phase 3 data.

## Validation results

| Check | Result |
|---|---|
| `npm ci`, lint, typecheck, build | Pass |
| `npm audit --omit=dev` | 0 vulnerabilities |
| `db:migrate` twice, `db:seed`, `db:generate` | Pass, no changes |
| Permission matrix | All 21 new commands and queries for 13 kinds of actor, as well as the earlier 51. Fails if one is added without an entry |
| Every page states its access | Pass, by browser test |
| Rules broken on purpose | 14 breaks. 13 caused test failures. The other removed a lock that the same command takes again, so it changed nothing |
| Speed of the page engine | About 20 ms for one check or one tree, with 20,000 pages and 2,000 restrictions, on this computer |
| No title, note or content in audit | Tested for publishing. Audit details accept IDs, codes and numbers only, by schema |
| `POSTGRES_PASSWORD` and `APP_SECRET` in any file git would add | Not found |
| CI | Not run before the report. The owner reported no separate result for `0f186b5`; CI passed later on `e7fcfe9`, which contains it |

## Tests executed

| Suite | Result |
|---|---|
| Unit | 166 passed |
| Integration | 1339 passed |
| Browser, `next dev` | 33 passed |
| Browser, production build (CI mode) | 33 passed |

Tests ran in PowerShell. The integration suite now takes about 2.5 minutes.

## Not tested

- Browsers other than Chromium, touch screens and screen readers.
- Pasting into the editor from other programs (Phase 6).
- The hourly purge running inside the web process. The function it calls was tested.

## Files changed

`src/app/`, `src/components/`, `src/db/`, `src/http/`, `src/infrastructure/outbox/worker.ts`, `src/modules/`, `drizzle/migrations/`, `tests/`, `next.config.ts`, `package.json` and the lock file, `README.md` and `CLAUDE.md` (C1), `docs/accepted-risks.md` (ADMIN-001, TITLE-001) and the Phase 4 plan.

## Risks

- Until Phase 5, two people editing one page can't merge their work. The second must copy their text and reload.
- A person who can view a restricted page can still copy its text by hand into an open page.
- `next.config.ts` raises the size of form requests to 2 MB, through a setting Next.js calls experimental.
- **DEV-001 is still undecided** and not recorded: 4 moderate findings in development dependencies. Recommendation: accept.

## Remaining issues

- Phase 5 converts drafts to Yjs (C4). Phase 8 shows versions, 9 sends notices by email, 11 adds search, and 13 lets a page's owner change.
- From earlier phases: uncaught errors bypass the logger (Phase 5), a production migration runner (Phase 19), a separate database user (Phase 17), HTTPS cookies and a real SMTP server untested, Ctrl+C on `npm run dev` untested, confirm the GitHub repository is private.

## Next-phase readiness

Ready to plan Phase 5 after owner review.
