# Phase 13 Completion Report

**Status: approved by the owner, 2026-11-27. Committed in `b124c6f`; GitHub Actions passed.**

## Summary

Pages can be marked Verified or Outdated. A verified page has a valid-to date. Its owner is reminded 14 days before that date, and after it the page shows Needs review (2.9, 2.14, 9.3). Tasks assigned to a person are collected under My tasks (3.4). Home shows My tasks, Awaiting my review, My drafts, Watched updates, Recent and Favorites (12.1). Profiles show name, initials, photo, title, SBUs and recent work the viewer can see (12.2). Search filters by verification and ranks Verified pages up and Outdated ones down (8.2, 8.3). C1 to C4 and D1 to D23 were built as approved, apart from the differences below.

## Environment

Node 26.13.0, PostgreSQL 17 (`postgres:17-alpine`), Versity S3 Gateway 1.11.0 for tests, Windows 11, Chromium. No packages were added.

## Policies

- **Verification is page information, not content** (C2, D1). It is stored as columns on `pages` and never makes a version. Publishing, restoring and removing versions don't change it. "Needs review" is never stored. It is worked out from the valid-to date: a verified page needs review from the day after its date, in UTC (D4).
- **Verifying, marking Outdated and removing the tag need `page.edit`** through the page engine (D2). Archived spaces don't grant edit, so they are refused. A hidden or missing page gives "Not found or no access". Organization admins get no access from any of it.
- **One owner** (C1). Verifying sets `pages.owner_user_id`, the verifier by default. The owner must be an active person who can edit the page, and that is checked when an owner is kept as well as when one is chosen. A change of owner is audited as `pages.owner-changed`, and access requests then go to the new owner.
- **Reminders** (D6). Every hour the worker marks each due page as reminded for its date and queues `notifications.verification-due`, one transaction per page. At delivery the page must still be verified for that date, not trashed, in an active space, and the owner must be active and able to edit it. Otherwise nobody is told. Emailing the reminder is on by default and can be turned off on the email choices screen.
- **My tasks** come from the current published version only (D8). They are kept in `page_tasks`, which is rebuilt in the same transaction as each publish and restore, and removed when a page is purged. `search:reindex` also rebuilds it, and the upgrade note in `README.md` 11 says so. Tasks are still ticked only in the editor (C3). My tasks links to the page, and to the editor for people who can edit it.
- **Every new list filters through the page engine** (D12): My tasks, each home section, a profile's recent work and the search filter. They use a new `pageFilterIn`, which is `pageFilter` worked out only in the spaces that can hold results. Awaiting my review and My drafts need `page.edit`; the others need `page.view`.
- **Profiles** are open to everyone signed in, at `/people/<id>`, and never show an email address (D14). SBUs are listed only where the viewer holds `sbu.view-members`, or on the person's own profile (C4). An anonymized person shows "Former user" and nothing else.
- **Photos** are PNG, JPEG or WebP, up to 2 MB, recognized by their bytes. SVG and everything else is refused (D17). They are scanned by ClamAV when it is on. They are stored through `FileStorageService` under a random key, and served only to people signed in, with the detected type, `nosniff`, a sandboxing content security policy and `private, no-cache`, as files are. A replaced or removed photo is deleted after commit through the outbox. Anonymizing removes the title and photo.
- **Audit** records `pages.verified` (with the date), `pages.marked-outdated`, `pages.verification-cleared` and `pages.owner-changed` (with both user IDs). It records `users.title-changed`, `users.photo-changed`, `users.title-removed` and `users.photo-removed` without their content. Outdated reasons, task text, titles and photos are never audited, logged or put in the outbox.

## Differences from the plan

- **A page never published can't be verified or marked Outdated.** It is refused as a conflict, because readers never see that page. The Verify screen says to publish first.
- **On a profile, ordinary SBU members see no SBUs except on their own profile.** C4 lists SBUs where the viewer holds `sbu.view-members`, and only SBU admins and organization admins hold it, so members of the same SBU don't see each other's SBUs. **This may not be what you want.** Changing it would mean letting members see their own SBU's members, which `sbu.view-members` doesn't allow today.
- **"See all" for Awaiting my review, My drafts and Watched updates shows up to 50 on home itself** (`/?more=drafts`, for example), as these lists have no screen of their own. My tasks, Recent and Favorites link to their own screens.
- **`page_tasks` keeps every task of the current version, assigned or not**, so it describes the version fully. My tasks lists only those assigned to the person.
- **Task text leaves mentions out.** A stored name wouldn't change when a person is renamed or anonymized.
- **The reminder notice names the verifier as its actor**, because a notice must have one. Its text doesn't show it: "<title>, which you own, is due for review. Verify it again or mark it Outdated".
- **Names link to profiles** on the page's owner line, history (publishers), comments, the admin user screen and home. Mentions in page text don't link yet. The header gained Home and My tasks links.
- **Removing your own photo is audited as `users.photo-changed`**, the same event as replacing it. An admin's removal has its own event.

## Incidents

- **The browser tests found a crash on home.** My drafts read its date through raw SQL, which gives text, not a date, so drawing it failed. It is now converted. The integration tests hadn't caught it, because they don't draw the screen.
- **A unit test found a bug in date checking.** An impossible date such as month 13 threw an error instead of being refused. Fixed.
- **My first permission matrix expected the wrong results** for a reader on the restricted page (forbidden instead of not found). The code was right. The expectations were corrected, and cases were added on a page the reader can view, so "forbidden" is covered too.
- **The first full `next dev` browser run had 2 failures.** One was the home crash above. I had filtered the output too tightly to see the second test's name, so it is unknown. The second run had 1 failure, `versions.spec.ts` "two versions are compared, and changes are reached by keyboard": `Change 1 of 3` didn't appear. That file passed 8 of 8 when rerun alone, and every test passed on the production build. This is the same slow-first-compile failure under `next dev` that Phases 11 and 12 reported. The editor's `Cannot read properties of null (reading 'commands')` was logged again, as before. Neither was investigated.
- **A mistyped shell command made an empty file** outside the scratchpad (`AppData\Local\claude\break.py`). It was removed at once, and nothing else was touched.
- **Temporary scripts** for the timing and for counting rows were run from `tests/helpers/` and then deleted. `git status` shows no leftovers.

## Migrations

`0018_verification-tasks-profiles.sql`, generated and reviewed. It:
- adds `page_tasks`, with a unique task ID per page, an assignee index and a text-length check;
- adds the verification columns to `pages`, with checks that the date is set only when the page is verified, the reason only when it is Outdated, the verifier and time together with the status, and that an unknown status is refused, plus a partial index on the valid-to date of verified pages;
- adds `title`, `photo_key`, `photo_kind` and `photo_changed_at` to `users`, with checks on the title's length, on the photo columns being set together, and on the photo's type;
- adds `verification_due` to the notification kinds check, and `email_verification_due` to email preferences.

No custom SQL. It was generated once, then removed before being applied and generated again after I corrected a check: `case x when null` never matches a null. It was applied to the test database from empty, and over the development database's Phase 12 data: 19 migrations, its 2 pages and 6 versions intact. `search:reindex` then rebuilt search and tasks for those 2 pages.

## Validation results

| Check | Result |
|---|---|
| `npm ci`, lint, typecheck, build | Pass. `npm ci` was not rerun, as no packages changed |
| `npm audit --omit=dev` | 0 vulnerabilities |
| `db:generate` | No changes |
| Permission matrix | `home-matrix.test.ts`: 22 operations for 11 kinds of actor, 254 tests in all. It fails if an exported function of the verification, tasks, home or profiles modules is added without an entry. It also checks, for each signed-in actor, that My tasks, home, a profile's recent work and the verified search filter hold exactly the pages they may view. It checks that an organization admin gets no content from them, and that hidden and missing pages give the same error |
| Every page states its access | `/tasks`, `/people/[userId]` and `/spaces/[spaceId]/pages/[slug]/verify` are in the check over every screen, which passes |
| Rules broken on purpose | 11 breaks, all caught: no view filter on tasks, watched updates or recent work; view instead of edit for review and drafts, and for verifying; no edit recheck when a reminder is delivered; a reminder sent again for the same date; the verified filter ignored; every SBU shown on a profile; any photo type accepted; anonymizing keeping the photo. A script changed one file at a time with exact text, checked each change applied, and restored the file |
| Measured: home on 10,000 pages in 20 spaces, 1,000 restricted, with 500 tasks, 200 verified pages owned by the measured person, 333 drafts and 20 watched spaces | Home, median of 5: 336 ms, under the 500 ms of D13. Home showing 50 watched updates: 321 ms. My tasks: 127 ms. A profile of the author of all 10,000 pages: 65 ms. Rebuilding tasks for every page in the test database (about 11,000): 47 s |
| No page content, task text or photo in audit, outbox or logs | Pass, tested for the Outdated reason and title in audit. Outbox payloads hold IDs, keys and dates only |
| `POSTGRES_PASSWORD` and `APP_SECRET` in any file git would add | Not found |
| CI | GitHub Actions passed on `b124c6f`, as reported by the owner |

## Tests executed

| Suite | Result |
|---|---|
| Unit | 555 passed |
| Integration | 4,185 passed, 1 skipped (real ClamAV), on the second full run |
| Browser, production build (CI mode) | 100 passed |
| Browser, `next dev` | 93 passed, 1 failed and 6 not run on the second full run (Incidents). A rerun of that file: 8 passed |

Tests ran in PowerShell. New: `verification-rules.test.ts` and `task-rules.test.ts` (unit); `home-matrix.test.ts`, `verification-tasks.test.ts` and `profiles.test.ts` (integration); `home.spec.ts` (browser). `migrations-and-seed.test.ts` now expects `page_tasks`, and `accounts.spec.ts` lists the three new screens.

The first full integration run had 4,184 passed, 1 failed and 1 skipped. The failure was the list of tables, which needed `page_tasks`.

## Not tested

- Screen readers, browsers other than Chromium, and real phones.
- A reminder by email, beyond the email choice. The email handler is the existing one, which looks up the text with `notificationText`.
- ClamAV scanning of photos with a real scanner. The scanner call is the same one files use.
- Photos on S3. They go through the same `FileStorageService`, which the file tests cover on S3.

## Files changed

- `src/modules/pages/`: `verification.ts`, `verification-rules.ts`, `tasks.ts` and `task-rules.ts` (new), and `add-version.ts`, `trash.ts`, `pages.ts`, `macros.ts` and `page-people.ts`.
- `src/modules/home/home.ts` (new).
- `src/modules/organization/`: `profiles.ts` and `profile-rules.ts` (new), and `users.ts`.
- Other modules: `src/modules/permissions/page-access.ts`, `src/modules/search/` (search and its rules), `src/modules/notifications/` (kinds, events, text, preferences, announce), `src/modules/comments/listing.ts`, `src/modules/versions/versions.ts` and `src/modules/auditing/audit-event-definitions.ts`.
- `src/db/schema/` (pages, users, notifications), `src/infrastructure/outbox/worker.ts` and `src/cli/reindex-search.ts`.
- `src/app/`: three new screens, two API routes and the profile actions, and the home, account, search, page, history, admin user and page action screens.
- `src/components/`: verification tag, task list and photo upload (new), and page content, comments and the signed-in header.
- `src/http/page-data.ts`, `drizzle/migrations/`, `tests/`, `README.md` 11 and the Phase 13 plan.

## Risks

- **Home is a third of a second on 10,000 pages.** That is fine at 100 users, but each section runs the access query in its own spaces. A person in many spaces with many drafts and tasks will see home slow first.
- **A photo stored just before the web process stops can be left in storage with nothing pointing to it.** Photos aren't recorded in `stored_objects`, so the leftover cleanup doesn't see them. It wastes up to 2 MB per such event and shows nothing to anyone. Phase 17 (hardening) could record them there.
- **Dates are UTC** (D4). For people far from UTC, a page turns Needs review up to a day earlier or later than their own calendar shows.
- **An assignee who can only view or comment can't tick their own task** (C3, as approved).
- **Moves across spaces (Phase 14) must carry the verification columns and rebuild nothing else.** Tasks keep their page ID, so they stay right.

## Remaining issues

- The SBUs-on-profile question above needs your decision.
- The `next dev` compare test that fails at random, and the editor's `commands` error, are still open from earlier phases.
- Mentions in page text don't link to profiles.

## Next-phase readiness

Phase 14 (moving, copying, archiving and deleting across spaces and SBUs) can move pages with their verification and owner as they are. It must recheck that the owner can still edit in the target space, or reminders stop until someone verifies again. Copies already start unverified. Tasks follow their page by ID and need no change.
