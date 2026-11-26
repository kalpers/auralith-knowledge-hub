# Phase 9 Completion Report

**Status: accepted by the owner, 2026-11-25. Committed and pushed to GitHub (`71fd715`).**

## Summary

People can share pages, watch pages and spaces, and are told in the app and by email about mentions, tasks, shares, published changes, access requests and removed restrictions. C1 to C6 and D1 to D30 were built as recommended, apart from the differences below.

## Environment

Node 26.13.0, PostgreSQL 17 (`postgres:17-alpine`), Versity S3 Gateway 1.11.0 for tests, Windows 11. No packages were added.

## Policies

- A notice is shown, counted, opened and emailed only while its reader can view the page. For access requests, the rule is administering the space, or owning and viewing the page (C5). One query decides it, in `src/modules/notifications/visible.ts`.
- Publishing and restoring write one outbox event with the page ID and version number. The worker works out who to tell after commit, and checks each person's access.
- Shares, access requests and removed restrictions are added in the command's own transaction. Their email goes through the outbox.
- Sharing gives no access. People who can't view the page get nothing. The sharer is told their names, and for a group only that some members can't open it.
- The outbox holds IDs and numbers only. Titles, notes, names and email addresses are read when an email is sent.
- Every new operation uses `requirePagePermission` or `requireSpacePermission`, or concerns only the actor's own notices, watches and choices.

## Differences from the plan

- **`notifications` has an `email_due_at` column**, which the plan didn't list. It records that an email is waiting, so that later publishes join it (D10) and an email more than 24 hours late is dropped (D26).
- `removeRestriction` and `requestAccess` now take whether email is on, as the account commands already do.
- New access requests and removed restrictions no longer appear under "Security notices" on the start page. Notices of those two kinds made before this phase stay there until dismissed.
- Restoring a version makes the restorer watch the page, as publishing does.
- The person who asks for someone else's access isn't told of their own request. A notice about a request stays after the request is dismissed.
- Asking for someone else's access when you already have 20 open requests is refused with a message. Asking for yourself stays silent, as before.
- The count shows "99+" above 99.
- The screen that lists watched pages shows the latest 200.
- The "Notifications" link also appears on the "Not found or no access" screen. It is the same whether or not the page exists.

## Migrations

`0013_notifications` adds three tables, and a column, check and index on `access_requests`. `0014_watch-own-pages` is custom SQL: active owners and version contributors watch their existing pages. Both were reviewed and applied over your Phase 8 data. Pages, versions and drafts were unchanged, as checked by count and checksum.

## Validation results

| Check | Result |
|---|---|
| `npm ci` (in a copy), lint, typecheck, build | Pass |
| `npm audit --omit=dev` | 0 vulnerabilities |
| `db:migrate` twice, `db:seed`, `db:generate` | Pass, no changes |
| Permission matrix | 15 new operations, in 30 cases, for 12 kinds of actor, and `requestAccessFor` in the page matrix. Fails if an operation is added without an entry. List, count and watched items for every kind of actor |
| Every page states its access | Pass, with the 3 new screens |
| Rules broken on purpose | 50 breaks, 42 caught at first. 4 showed missing tests, which were added; all 4 breaks are now caught. 4 removed checks that another layer repeats: trashed pages and inactive people when announcing, inactive people when emailing (the access check excludes them), and one person's IDs when marking read (only their own are chosen) |
| Unread count, 20,000 pages in 10 spaces with 2,000 restrictions, on this computer | 17 ms with none, 35 ms with one unread, about 260 ms with 100 across all ten spaces. A first version took 330 ms with one, so the query was changed. A page takes 75 ms |
| One publish with 100 space watchers | Publishing 90 ms. Announcing, in the worker, 2.7 s |
| No title, note, address or content in audit, outbox or idempotency rows | Pass, tested |
| `POSTGRES_PASSWORD` and `APP_SECRET` in any file git would add | Not found |
| CI | Pass, as reported by the owner after pushing `71fd715` |

## Tests executed

| Suite | Result |
|---|---|
| Unit | 461 passed |
| Integration | 2909 passed, 1 skipped (real ClamAV) |
| Browser, `next dev` | 78 passed in the second full run. The first had 3 failures, described below |
| Browser, production build (CI mode) | 78 passed in the second full run. The first had 2 failures, described below |

Tests ran in PowerShell. The first full browser runs failed 3 tests. Two were from this phase: the list of screens lacked the new ones, and a test looked for the removed-restriction notice on the start page. The third, comparing versions by keyboard, failed under `next dev` only and passed against the production build. The full integration run took 15 minutes the first time and 7 the second.

## Not tested

- Notification email through a real SMTP server. The handlers were tested with a stand-in mailer; the mailer itself is tested with account email.
- The three worker loops running inside the web process. The functions they call were tested, and browser tests show notices arriving.
- Browsers other than Chromium, screen readers, phones.
- An email repeated when the server stops while sending.

## Files changed

`src/app/` (new: notifications, account notifications, share; every signed-in screen uses the new `Page`), `src/components/`, `src/db/`, `src/http/`, `src/infrastructure/outbox/`, `src/modules/` (new: `notifications`), `drizzle/migrations/`, `tests/`, and the Phase 9 plan.

## Risks

- Email can't be taken back. A title stays in someone's inbox after their access ends.
- Telling the sharer that a group's members can't all open a page reveals that much, as C2 says. A group of one reveals that person.
- Announcing to many watchers runs in the web process's worker for a few seconds, outside any lock. Notices can arrive up to about 5 seconds after a publish.
- Delivery is at least once, so an email can repeat in rare cases (D28).
- Sharing and asking for access have no rate limit beyond 20 recipients and 20 open requests (Phase 17).

## Remaining issues

- Phase 10 adds replies, 13 verification reminders and the home feed, 16 the visual design, 17 rate limits and retention settings.

## Next-phase readiness

The owner accepted the phase. Ready to plan Phase 10.
