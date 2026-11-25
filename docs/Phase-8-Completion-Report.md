# Phase 8 Completion Report

**Status: accepted by the owner, 2026-11-25. Committed and pushed to GitHub (`a71f32f`).**

## Summary

People can see a page's history, read and compare old versions, and restore one. Space admins can remove versions that hold something sensitive, with their files. C1 to C4 and D1 to D24 were built as recommended, apart from the differences below.

## Environment

Node 26.13.0, PostgreSQL 17 (`postgres:17-alpine`), Versity S3 Gateway 1.11.0 for tests, Windows 11. Added `diff` 9.0.0 (BSD-3-Clause, no dependencies).

## Policies

- History uses `requirePagePermission`. Removal also needs `space.administer`.
- Missing and removed versions, and hidden, missing and trashed pages, give one error.
- Removing a version deletes its row. `removed_page_versions` keeps the number, publisher, times, remover, reason and an optional note.
- The database allows deleting a version only once its removal is recorded, and never the current one.
- `README.md` 7.2 and `CLAUDE.md` have the exception approved in C3.

## Differences from the plan

- **`file_versions` gained `added_in`**, which the plan didn't list. Without it, C3 can't tell files added in the file list. For files added before this phase it is empty, so they are offered for removal but not ticked.
- **Kept drafts that nobody edited always go with a removal.** Restoring leaves one, which holds the replaced version's text and which nobody can recover. Edits accepted in the last moments before such a restore, and not yet stored, would go with it.
- Removing the last version of a file writes both `files.version-removed` and `files.purged`.
- The remover's reason, not only the note, is shown only to space admins.
- "Formatting changed" covers settings too, such as a heading's level. A ticked task shows its old and new state.
- Cells that span rows lose the span in a comparison where rows were added or removed.

## Migrations

`0011_versions` adds a table and two columns. `0012_version-removal` is custom SQL: it replaces the two append-only functions and protects the new table. Both were reviewed and applied over the owner's Phase 7 data. Versions and drafts are unchanged.

## Validation results

| Check | Result |
|---|---|
| `npm ci` (in a copy), lint, typecheck, build | Pass |
| `npm audit --omit=dev` | 0 vulnerabilities |
| `db:migrate` twice, `db:seed`, `db:generate` | Pass, no changes |
| Permission matrix | All 7 operations for 14 kinds of actor. Fails if one is added without an entry |
| Every page states its access | Pass, with the 4 new pages |
| Comparison rebuilds both versions | Pass, for every block and 300 random pairs |
| Two 1 MB pages compared, on this computer | Similar 0.6 s, entirely different 0.3 s, including the test's own checks |
| Rules broken on purpose | 45 breaks, 42 caught at first. One showed a missing test, now added but not run against the break. One removed a permission check that the command makes just before. One removed a flag that other code usually sets too, so the notice of a shortened comparison may be missing in rare cases |
| No title, note or content in audit, outbox or idempotency rows | Pass, tested |
| Removed text in no row of the page, including Yjs state | Pass, tested |
| `POSTGRES_PASSWORD` and `APP_SECRET` in any file git would add | Not found |
| CI | Pass, as reported by the owner after pushing `a71f32f` |

## Tests executed

| Suite | Result |
|---|---|
| Unit | 453 passed |
| Integration | 2459 passed, 1 skipped (real ClamAV) |
| Browser, production build (CI mode) | 70 passed |
| Browser, `next dev` | 69 of 70 passed in the full run. The other looked for a wrong label. It was corrected, and passed in a second run of two files (19 passed) |

Tests ran in PowerShell. The first full integration run failed one test, which lists every table. It was corrected, and the whole suite run again.

## Not tested

- Restoring in the app while the collaboration process is stopped. The call that refuses was tested alone.
- Real ClamAV, as it is unaffected, and S3 for removed file versions. Storage itself has tests for both adapters.
- Browsers other than Chromium, screen readers, phones.
- Comparing pages with very many tables in the browser.

## Files changed

`src/app/`, `src/components/`, `src/db/`, `src/http/`, `src/modules/` (new: `versions`), `drizzle/migrations/`, `tests/`, `package.json` and the lock file, `README.md`, `CLAUDE.md`, and the Phase 8 plan.

## Risks

- Removal can't reach the current version, the draft, other versions, copied pages, downloads or backups. The screen says so.
- A file used only by text typed in the last seconds, and not yet stored, can be removed. It then shows as deleted (D19).
- Comparing runs in the web process, and can hold it for up to about a second.

## Remaining issues

- Phase 9 sends notices, 10 adds comments, 14 moves history between spaces, 15 exports, 16 does the visual design, 17 covers rates and retention.

## Next-phase readiness

The owner accepted the phase. Ready to plan Phase 9.
