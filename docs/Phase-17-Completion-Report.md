# Phase 17 Completion Report

**Status: approved by the owner, 2026-11-29. Committed in `ff0e40a`; GitHub Actions passed.**

## Summary

Organization admins and SBU admins can read the audit log (13.7), filter it and download it as CSV. Page titles show only to people who can open the page. Trash is kept for a period the organization chooses, and the screen lists how long everything else is kept. Every request is rate-limited by person or network address. Every screen gets a strict Content Security Policy with a fresh script nonce, plus the other security headers. The app now connects as a database role that can't change the schema or alter audit rows. `npm run backup`, `backup:verify` and `backup:restore` back up the database and files together, and a test restores a backup and checks it (14.4). C1 to C3 and D1 to D28 were built as approved, apart from the differences below; D13 was amended with the owner during the build.

## Environment

Node 26.13.0, PostgreSQL 17 (`postgres:17-alpine`), Windows 11, Chromium. No new npm packages. On this machine: PostgreSQL 17.12 command-line tools, installed with winget, with the server, pgAdmin and Stack Builder left out; no service was added. `POSTGRES_BIN_DIR` points to them in `.env`.

## Policies

- **Audit viewer (D1 to D5).** `audit.view` (organization admin role) reads every event at `/admin/audit`, and `sbu.view-audit` (SBU admins) reads the events recorded with their SBU at `/sbus/[sbuId]/audit`. Personal space events show only to organization admins. The screens have filters for dates (UTC), kind of event, SBU, and person or item. The person and item filters come from links in the table and on the user, group, space settings, page restrictions and SBU screens. 50 rows a page, with keyset paging on time to the microsecond and ID. Every event and detail field has a label in plain words (`audit-labels.ts`); a missing label fails the typecheck and a unit test.
- **What admins see (C2).** Names are resolved through the existing access rules. People and SBUs are always named. A group is named only to those who manage it. A space is named to those who can view it, and archived or deleting spaces to organization admins, as on their archived spaces screen. A page title or file name shows only to those who can view the page. A template is always "A template". Hidden and missing pages get the same label, "A page you can't open".
- **CSV export (D4).** The same filter, labels and hiding as the screen, up to 10,000 rows. Cells that a spreadsheet would treat as formulas get a leading apostrophe. Each export is audited as `auditing.exported` with the row count, the scope and which filters were set, never their values.
- **Retention (C1, D8, D9).** Audit rows are never deleted. `organizations.trash_days` (30 to 365, default 90) decides when the hourly cleanup purges both page and file trash. Changing it is audited as `organization.trash-days-changed`. The trash screen shows the period, and the settings screen has a "Data kept" list.
- **Released files (C3).** `files.object-released` is queued 24 hours ahead, for files and profile photos alike. Nothing in the app can reach the bytes after release.
- **Rate limits (D10 to D14).** Fixed windows in memory (`infrastructure/rate-limit`), shared on `globalThis` by the proxy, route handlers and actions. The limits are as in D11. The collaboration process keeps its own count per server. Over a limit, the response is HTTP 429 `rate_limited` with `Retry-After`; forms say "Too many attempts. Try again in N minutes." The first refusal in each window is logged with the limit, user ID and address; refusals are never audited. `RATE_LIMITS=off` is refused unless `APP_BASE_URL` is on loopback.
- **Client address (D13, amended).** Next.js 16 fills `X-Forwarded-For` from the socket only when a request arrives without one. The address is the entry `TRUSTED_PROXY_HOPS` places from the right, or the last entry with no proxy. The web process warns at startup when no proxy is trusted but `APP_BASE_URL` isn't on this machine.
- **Headers (D15 to D17).** `src/proxy.ts` makes a nonce for each screen request and sets `script-src 'self' 'nonce-…' 'strict-dynamic'`, with `'unsafe-eval'` only under `next dev`. It also sets `style-src 'self' 'unsafe-inline'`, `connect-src` to this site and the live editing address, `frame-src https:`, `object-src 'none'`, `base-uri 'none'`, `form-action 'self'` and `frame-ancestors 'none'`. Every screen renders on request (`connection()` in the root layout). `next.config.ts` sets `nosniff`, `X-Frame-Options: DENY`, `no-referrer`, `Permissions-Policy`, and COOP and CORP `same-origin`. HSTS is added only over HTTPS. Downloads keep their sandboxed policy.
- **Database roles (D18 to D20).** `npm run db:migrate` runs migrations as the owner in `MIGRATION_DATABASE_URL`, then `db:roles`. That creates or updates the runtime role from `DATABASE_URL` with a SCRAM verifier computed in Node, so the password never reaches the server's logs. The role gets `LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT`, `SELECT`, `INSERT`, `UPDATE` and `DELETE` on tables but only `SELECT` and `INSERT` on `audit_events`, no `CREATE` and no `TRUNCATE`, and nothing in the `drizzle` schema. Both processes and every other command use it.
- **Backups (D21 to D26).** The backup holds the transaction open, exports a PostgreSQL snapshot and runs `pg_dump --snapshot`. It reads the stored object and photo keys and every table's row count from that same snapshot, so the dump and the file list match exactly. Files go through `FileStorageService` with SHA-256 checksums. `backup:verify` checks every checksum and runs `pg_restore --list`. `backup:restore` verifies first, then refuses a database with tables, a file store holding any of the backup's files, or a backup from a newer Auralith Knowledge Hub. It restores as the owner with `--single-transaction`, sets up the runtime role, writes the files and compares every table's row count. `docs/Backups.md` is the guide.

## Differences from the plan

- **D13 amended with the owner** (see Policies).
- **The CSV download is a button that sends `fetch`, not a plain form.** With `Referrer-Policy: no-referrer`, Chrome sends a form's POST with `Origin: null`, which the same-origin check refuses. The other forms are server actions, which use `fetch` already.
- **Restore checks the backup's own keys, not that the file store is empty.** `FileStorageService` can't list. It refuses if any of the backup's files is already there.
- **`frame-src` is `https:`.** Reading the embed sites from the database on every request isn't worth it; the server already allows only those sites into content.
- **The "share" limit covers sharing and access requests.** Publishing is limited only by the general 300 a minute. Counting publishes that send mentions would have meant a limit inside the publish workflow.
- **Quick find counts as a search.** The search screen can't answer 429, so it shows "Too many searches in a short time" and no results.
- **The sign-in limit is checked in Auth.js's `authorize`,** before any database work, and the sign-in form has its own message for it.
- **Signed-out requests count against "account links" only on the account link actions** (reset, invitation). Other signed-out requests count only against the proxy's address limit, so a signed-out page full of images can't block a reset.
- **`npm run db:seed` and `admin:create` run as the runtime role.** They need no more, so only migrations, `db:roles` and backups use the owner.
- **`npm run db:migrate` now also runs `db:roles`,** so a new table can't be left without grants after an upgrade.
- **The logger has a `warn` level and three new fields** (`limit`, `userId`, `address`). The address is logged only if it looks like an IP address.
- **New files outside the plan's list:** `components/audit-download.tsx`, `components/audit-links.tsx`, `tests/helpers/owner-database.ts` (an owner connection for tests that change triggers or check what they refuse), `tests/helpers/sbu-admin.ts`, `tests/helpers/measure-audit.ts` (D6, kept so it can be rerun).
- **The CSP browser check has no embed in it.** An embed would load an outside site in tests; the unit test covers `frame-src`.

## Moving an existing database to the two roles (D19)

This was done on this machine as follows:

1. `.env` was copied to `.env.before-phase-17` (ignored by git).
2. `MIGRATION_DATABASE_URL` and `TEST_MIGRATION_DATABASE_URL` were set to the old `DATABASE_URL` and `TEST_DATABASE_URL`. The existing superuser, `scribehall_app`, owns the schema and stays the owner.
3. `DATABASE_URL` and `TEST_DATABASE_URL` were changed to the user `scribehall_runtime` with a new random password.
4. `npm run db:migrate` created the role and its grants.

On a new installation, `.env.example` names the owner `scribehall_owner`. To rename the local owner to match, an optional step: stop the app, run `ALTER ROLE scribehall_app RENAME TO scribehall_owner` and set its password again from another superuser, then update `POSTGRES_USER` and both owner URLs.

## Incidents

- **Next.js gives no socket address.** Found before any limit was built. It fills `X-Forwarded-For` from the socket only when the request has none, so a client could choose its own address. The owner chose the trusted-proxy rule over a custom Node server (D13, amended).
- **A plain form POST to the CSV export was refused (403).** With `Referrer-Policy: no-referrer`, Chrome sends `Origin: null` on a form navigation, and the same-origin check refuses that. Found by the browser test. The download now goes through `fetch`, like every other action; the policy and the check are unchanged.
- **Tests that inject faults or check triggers needed the owner.** With the runtime role, `create trigger`, `alter table … disable trigger`, `session_replication_role` and `truncate` now fail with "permission denied" before any trigger runs. These statements in 6 test files now run as the owner through `tests/helpers/owner-database.ts`, so they still test the triggers, and the runtime role's refusals have their own tests. Nothing was removed or weakened.
- **The first full integration run had 2 failures.** One was a versions test still truncating as the runtime role (fixed as above). The other was a 20-second timeout in the notification matrix while `npm run build` ran at the same time. Run alone, both passed, and the next full run passed completely.
- **Tests that remove stored bytes** now bring the 24-hour delay forward first (`makeReleasesDue`), and a new test checks the delay itself.
- **Two screens were missing from the browser tests' screen lists** (`accounts.spec.ts` access check, `look-and-feel.spec.ts` axe check). Both lists now have them.
- **The comments browser test's setup needs about 37 s on Windows, over its 30 s budget** against the production build. It failed with and without the new proxy (37.0 s and 38.7 s), so the proxy isn't the cause. The setup hook now has 90 s; no assertion changed.
- **Under `next dev`, one comments test fails on this machine:** the editor takes about 14 s to compile on first open and appears after the test's 15 s wait. The same test fails the same way on the Phase 16 code (checked by stashing this phase's changes), so it predates this phase. It passes against the production build, as CI runs it.
- **Lint caught a component importing the database** (`audit-links.tsx`), and `process.env` used outside `src/config/` in the backup module and a test. All three were fixed.
- **The D6 measurement script needed two fixes** (active users need a password hash; SBU memberships need the organization), then ran.
- **The local `.env` was changed** for the two roles (see above), and the PostgreSQL 17 client tools were installed with the owner's approval.

## Migrations

`0021_hardening.sql`: `organizations.trash_days` with its check constraint, and the indexes `audit_events_actor_time_index` and `audit_events_event_time_index`. Reviewed. `db:generate` reports no changes.

## Validation results

| Check | Result |
|---|---|
| `npm ci`, lint, typecheck, build | Lint, typecheck and build pass. Every screen renders on request, and the proxy is in the build. `npm ci` not run locally; CI installs with it |
| `npm audit --omit=dev` | 0 vulnerabilities |
| New packages | None |
| Unit tests | 31 files, 924 tests pass |
| Integration tests (runtime role, PowerShell) | 45 files, 4,769 pass, 1 skipped (as before) |
| Browser tests, production build (`CI=1`) | 120 pass |
| Browser tests, `next dev` | 102 of 104 passed in the full run. The accounts screen list was fixed and passes. One comments test fails on first compile, as it does on the Phase 16 code (see Incidents) |
| `db:generate` after the migration | No changes |
| Backup, verify, restore | The integration test backs up the shared test database from disk and restores it to the S3 test gateway and a second database: page and files open as the runtime role, and row counts match. A damaged file fails verify and restore; non-empty targets are refused. `npm run backup` and `backup:verify` also ran against the local development database (3 files) |
| Rules broken on purpose | Caught by tests: an SBU admin reading another SBU's events (refused), a restricted title shown to an organization or SBU admin (hidden in list and CSV), a hidden page told apart from a missing one (same label), the runtime role updating, deleting or truncating audit rows or dropping a trigger (refused), a limit not enforced (each of the 12 refuses past its limit and allows after its window), an inline script or CSP violation on any screen (none, both modes) |
| D6, 1,000,000 events | Median (slowest of 7): newest 48 (77) ms, one month 36 (48), kind 35 (38), one person 30 (34), one item 190 (238), person named in details 186 (201), SBU filter 32 (34), SBU admin's own log 30 (36), kind and month 28 (34). All within 300 ms |
| Headers | Checked by the browser test on the production build: a different nonce per request on Home, the audit log and sign-in, matching `nonce` attributes in the HTML, `X-Frame-Options`, `nosniff`, `no-referrer`, COOP, `Permissions-Policy`, no HSTS over http, and the export's sandboxed policy |
| GitHub Actions | Passed on `ff0e40a`, with the two roles and `postgresql-client-17` |

## Known limits and follow-ups

- Rate-limit counts are lost when a process restarts (D10).
- Without a trusted proxy, someone on the server itself could choose the address limits count against (D13).
- Backups aren't encrypted by the scripts, and removed or purged content stays in older backups until they are deleted (`docs/Backups.md`).
- Embeds are allowed by `frame-src https:` in the policy; the allow list is enforced on the server only.
- Phase 18 should look again at the comments setup time and the `next dev` first compile, with the load tests.
- `CLAUDE.md`'s command list could add `npm run db:roles` and the three backup commands; left for the owner to edit.
