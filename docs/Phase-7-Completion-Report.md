# Phase 7 Completion Report

**Status: accepted by the owner, 2026-11-25. Committed and pushed to GitHub (`542cdef`).**

## Summary

Pages hold files, images and video, stored on disk or in S3, with every download authorized. Files have versions, previews, trash and optional virus scanning. C1 to C5 and D1 to D27 were built as recommended, apart from the differences below.

## Environment

Node 26.13.0, PostgreSQL 17 (`postgres:17-alpine`), Versity S3 Gateway 1.11.0 for tests, Windows 11. Added `@aws-sdk/client-s3` and `@aws-sdk/lib-storage` 3.1177.0, `pdfjs-dist` 6.5.438, `file-type` 22.3.0 and `image-size` 2.1.0.

`FILE_DIRECTORY` is now required. `FILE_DIRECTORY=.local/files` was added to the owner's `.env`.

## Policies

- A file's rights come only from its page, through `permissions/file-access.ts`. Readers see only versions a published page used, or that were added in the file list.
- Content is schema version 3. Version 2's checker is kept in `content-v2.ts`, and a test fails if it changes.
- Only the kinds in D9 are ever named in a download. HTML, SVG and PDF are sent as unknown bytes.
- A stored object is recorded before its bytes are written, so nothing stored is lost track of.

## Differences from the plan

- **Uploads may take an hour.** Node ends any request over five minutes, which would refuse large files on slow connections. Next.js has no setting, so a Node hook sets it (`long-uploads.ts`).
- Files can be in table cells, columns and expands, but not in panels, quotes or lists.
- A copied page's files are covered by its `pages.copied` audit event. A file copied by pasting has its own, `files.copied`.
- Changing the size limit is audited.
- Integration tests now have 20 seconds each, not 5. One that reads every user and space passed alone, but reached 5 seconds after the new tests filled the shared test database.

## Bugs found and fixed

- A download the browser abandoned could leave a file open, which ends the process in Node 26.
- A scanner that failed early left the stored file open.
- Closing a PDF preview before it had loaded left it loading.
- A preview opened inside a paragraph, which is invalid HTML.
- The outbox waited for email to be on. File removal now runs without it, and emails still wait.

## Migrations

`0009_files` adds three tables and the size limit. `0010_file-versions-append-only` adds triggers. Both were reviewed and applied over Phase 6 data. No drafts or versions are changed.

## Validation results

| Check | Result |
|---|---|
| `npm ci` (in a copy), lint, typecheck, build | Pass |
| `npm audit --omit=dev` | 0 vulnerabilities |
| Licenses | Read from the lock file. The new packages are Apache-2.0 and MIT |
| `db:migrate` twice, `db:seed`, `db:generate` | Pass, no changes |
| Permission matrix | Every file operation, for 13 kinds of actor. Fails if one is added without an entry |
| Every page states its access | Pass. No new pages |
| Both storage adapters, one set of tests | Pass |
| Real ClamAV, clean and EICAR | Pass, scanner only. Uploads were tested with a stand-in |
| Rules broken on purpose | 39 breaks, 38 caught. The other removed a check that publishing repeats |
| Memory while uploading 100 MB to disk | No measurable increase. The test allows 60 MB |
| No names, content or checksums in audit or outbox | Pass, tested |
| `POSTGRES_PASSWORD` and `APP_SECRET` in any file git would add | Not found |
| Phase 6 paste fix's browser test | Pass, in both modes |
| CI | Pass, as reported by the owner after pushing `542cdef` |

## Tests executed

| Suite | Result |
|---|---|
| Unit | 424 passed |
| Integration | 2037 passed, 1 skipped (real ClamAV, run separately and passed) |
| Browser, `next dev` | 62 passed |
| Browser, production build (CI mode) | 62 passed |

Tests ran in PowerShell. The owner's server was using the ports, so browser tests ran in a copy on ports 3200 and 3201, with its own database. The copy had the final code. The test time limit and this report came after.

## Not tested

- **Real AWS S3.** Phase 19.
- **An upload over five minutes through the app.** The hook was tested alone: a slow request was refused before it and accepted with it.
- Real videos playing, real phones' photos, and pasting images from the real Word, Google Docs and Confluence.
- Uploading through the app with S3 or ClamAV on. Their code was tested below that.
- Browsers other than Chromium, and screen readers.

## Files changed

`src/app/`, `src/components/`, `src/config/`, `src/db/`, `src/http/`, `src/infrastructure/`, `src/modules/`, `drizzle/migrations/`, `tests/`, `.github/workflows/ci.yml`, `docker-compose.yml`, `.env.example`, `vitest.config`, `package.json` and the lock file, and the Phase 7 plan.

## Risks

- Files and the database must be backed up together (Phase 17).
- An upload being refused part way can look like a lost connection, because the browser stops hearing.
- If storage refuses to remove bytes eight times, they stay, with a failed outbox event.
- Large images are sent whole, at their original size (D20).

## Remaining issues

- PDFs that need character maps, such as some Chinese and Japanese ones, or JPEG 2000 images, may show incompletely in the preview. They download correctly.
- A PDF preview is a picture, without selectable text.
- ClamAV's own size limit must be at least the upload limit, or larger files are refused. `.env.example` says so.
- Phase 9 sends notices, 11 searches filenames, 12 adds the file list macro, 14 moves files with pages, 16 does the visual design, 17 adds quotas.

## Next-phase readiness

The owner tested image and PDF files and accepted the phase. Ready to plan Phase 8.
