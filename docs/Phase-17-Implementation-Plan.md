# Phase 17: Hardening Implementation Plan

**Status: approved by the owner, 2026-11-29. C1 to C3 and D1 to D28 as recommended.**

## Purpose

Make the installation safe to run and recover: an audit viewer (13.7), clear retention, rate limits, security headers, a less privileged database user, and documented, tested backup and restore of the database and files together (14.4). Earlier phases left these items for Phase 17: network rate limits (Phase 2 D4), request rates for comments, sharing, uploads, search and live editing (Phases 5, 7, 9, 10, 11), retention settings (Phases 8, 9), the separate database user (Phase 1 D5), a strict Content Security Policy (Phase 16 D2) and backups (Phases 7, 15).

## Starting state, checked 2026-11-29

- Phase 16 is accepted and committed (`a14940b`, CI passed). The working tree is clean. The last migration is `0020_appearance.sql`.
- `audit_events` (Phase 1) holds IDs and small values only, checked per event by `audit-event-definitions.ts` (about 110 events). Triggers refuse `UPDATE`, `DELETE` and `TRUNCATE`. Indexes are on organization and time, SBU and time, and target. Nothing reads the table except tests.
- The app, the collaboration process, migrations and tests all connect as `scribehall_app`, which is the container's superuser, so it could switch the audit triggers off.
- Retention runs hourly in the web process's worker (`outbox/worker.ts`): delivered outbox rows 30 days, idempotency keys, sessions 30 days, page trash 90 days (2.13), file trash 90 days, discarded drafts 30 days (4.8), notifications 90 days. All are constants. Audit rows are never deleted.
- Rate limiting: none. Sign-in has account lockout (5 failures, then 15 minutes, doubling to 24 hours). Uploads and exports have per-person concurrency caps. Nothing reads a client's network address.
- Headers: only `Referrer-Policy: no-referrer` (`next.config.ts`). No middleware or `proxy.ts`. Next.js 16.4. Phase 16 added no inline scripts. Eleven React `style` attributes (widths, alignment, indentation, live editing colors), and Mermaid writes `<style>` inside its SVGs.
- Files: released storage objects are removed by the outbox event `files.object-released` within about 5 seconds of the commit. Profile photos are stored outside `stored_objects` (Phase 13 report).
- Backups: none. `.env.example` says to back up the file folder with the database.
- Route handlers: 10 under `src/app/api`. Form actions all pass through `http/run-action.ts`.

## Conflicts needing a decision

| ID | Conflict | Recommendation | Reason |
|---|---|---|---|
| C1 | The roadmap lists "retention", but the audit log is append-only (13.7, `README.md` 7.2) with no exception for audit rows. Phase 1 C3 said Phase 17 must ask before adding a deletion path. | **No deletion of audit rows. They are kept for as long as the installation exists. "Retention" in this phase covers everything else (D8, D9).** | Keeps 13.7 and 7.2 unchanged. At 10 to 100 users the table grows by roughly 100,000 to 1,000,000 rows a year, which PostgreSQL handles easily with the existing indexes. |
| C2 | 13.7 says organization admins see all events, but they get no content access, and "titles of restricted pages are hidden". | **Organization admins see every event. Each target is labeled only if the viewer can see it today through the existing access functions: a page title only if they can view the page, a space name only where they can already see that space's name. Otherwise the label says "A page you can't view" or "A space", with no title. Details never hold content (unchanged).** | Matches 13.7 without giving admins content access. Seeing that something happened is not seeing content. |
| C3 | A consistent backup (D15) needs stored files to stay in place while it runs, but released bytes are deleted within seconds. That includes the bytes of a file version removed as sensitive (5.5). | **Delay the removal of released bytes by 24 hours. The screen for removing a version says the bytes are deleted within a day (the Phase 8 screen already says backups are not changed).** | Without the delay, a backup can lose a file deleted while it runs. 24 hours covers any backup of this size. The bytes are already unreachable from the app at once; only storage keeps them a day. |

## Decisions for the owner

### Audit viewer (13.7)

| ID | Question | Recommendation | Reason |
|---|---|---|---|
| D1 | Who sees what? | **New organization permission `audit.view` (admin role): every event. New SBU permission `sbu.view-audit` (SBU admins): events whose `sbu_id` is one of their SBUs. Nobody else, and nobody sees personal space events except organization admins. Checked in `permissions`, never by role name.** | 13.7. The `sbu_id` recorded at the time decides, so a space moved to another SBU doesn't carry its history to the new SBU's admins. |
| D2 | Screen? | **`/admin/audit` for organization admins and `/sbus/[sbuId]/audit` for SBU admins, the same component. A table: time, event in plain words, who did it, what it was about, SBU, and the details in plain words (people named, permissions before and after, counts). 50 rows a page, newest first, with "Older" and "Newer" links (keyset paging on time and ID).** | Plain words over event codes; keyset paging stays fast on a large table. |
| D3 | Filters? | **Date range (UTC), kind of event (by domain: sign-in, accounts, SBUs, groups, spaces, pages, files, templates, organization), person who did it, person or item it was about (by ID from a link), and SBU (organization admins only). Links from a user, SBU, group, space and page admin screen open the viewer filtered to it, where the viewer may use them.** | The questions admins ask: what did this person do, what happened to this item, what happened last week. |
| D4 | Export? | **A CSV of the current filter, up to 10,000 rows, with the same labels and hiding as the screen. Audited as `auditing.exported` with the row count and the filter's shape (which filters were set, not their values).** | Admins hand audit trails to others. Auditing the export keeps it accountable. |
| D5 | Event labels? | **One table of plain-words labels for every event in `auditing`, with a unit test that each event in `auditEventDefinitions` has one.** | A new event can't reach the screen without a label. |
| D6 | Indexes? | **Add `(organization_id, actor_user_id, occurred_at)` and `(organization_id, event, occurred_at)`. Measured on 1,000,000 generated rows: each filter answers within 300 ms.** | The filters in D3 need them. |
| D7 | ADMIN-001 review (its trigger is "the audit viewer")? | **Keep the risk accepted, and add a control: the viewer shows every reset link, two-step removal and email change by an admin, and every organization admin can see what the others did. Record the change in `accepted-risks.md` after your approval.** | The viewer makes misuse visible to other admins, which is what the risk relied on. |

### Retention

| ID | Question | Recommendation | Reason |
|---|---|---|---|
| D8 | Which periods become settings? | **One organization setting, "Keep trash for" 30 to 365 days, default 90, for pages and files together (2.13). Changing it is audited (`organization.trash-days-changed`). The other periods stay fixed in code.** | 2.13 says "90 days by default", which implies a choice. The others are approved values (4.8) or housekeeping nobody has asked to change. |
| D9 | Showing the rest? | **A "Data kept" section on the settings screen listing each period: audit (always), trash (the setting), discarded drafts 30 days, notifications 90 days, sessions 30 days, delivered email and notices 30 days. Text says backups keep data beyond these periods.** | Admins can answer "how long do we keep X" without reading code. |

### Rate limits

| ID | Question | Recommendation | Reason |
|---|---|---|---|
| D10 | Where are counts kept? | **In memory, in each process, in `src/infrastructure/rate-limit/`: fixed windows per key, cleaned up as they expire. Lost on restart.** | Exactly one web and one collaboration process run (`README.md` 3), and no Redis is allowed (2). Losing counts on restart only resets limits early. |
| D11 | Limits? | **Per network address: sign-in 30 attempts in 15 minutes; password reset and invitation links 10 in 15 minutes; all other requests 600 a minute. Per person: comments and replies 30 a minute; shares, mentions-sending publishes and access requests 30 an hour; uploads 60 an hour; imports 20 an hour; exports 30 an hour; searches 60 a minute; collaboration tokens 60 a minute; anything else 300 a minute. Collaboration process: 30 connections a minute per person. The health check is exempt.** | Generous for a person working normally, tight where abuse sends email or uses CPU. Account lockout (13.4) stays as it is. |
| D12 | Response? | **HTTP 429 with the structured error `rate_limited` and `Retry-After`. Forms show "Too many attempts. Try again in N minutes." Logged with the limit's name, the user ID and the network address. Not audited.** | Follows `README.md` 9. A flood of audit rows would bury real events. |
| D13 | The client's network address? | **The socket address, unless `TRUSTED_PROXY_HOPS` (default 0, read in `src/config/`) says how many proxies to trust, in which case the address that many hops back in `X-Forwarded-For`. Phase 19 sets it for its proxy.** *Amended with the owner, 2026-11-29: Next.js 16 gives no socket address, only `X-Forwarded-For`, which it fills from the socket only when the client sent none. With 0 hops the address is the one Next.js records; only someone on the server can forge it, as the web process listens on 127.0.0.1. Startup warns when `APP_BASE_URL` is not on loopback and hops are 0.* | Trusting the header without a proxy lets anyone pick their own address. |
| D14 | Tests? | **`RATE_LIMITS=off` for browser tests, refused unless `APP_BASE_URL` is on loopback. Unit tests for windows and keys with a test clock; integration tests that each limit in D11 refuses the request after it and lets it through after the window.** | The browser suite signs in hundreds of times from one address. Limits are proven where they are enforced. |

### Security headers

| ID | Question | Recommendation | Reason |
|---|---|---|---|
| D15 | Content Security Policy? | **Set in a new `src/proxy.ts` with a fresh nonce per request: `default-src 'self'; script-src 'self' 'nonce-…' 'strict-dynamic'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'` plus the collaboration address; `frame-src` the `https:` addresses allowed by the embed rules; `object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`. Every screen renders on request (all are signed in already).** | No script runs without the nonce. Inline styles must stay allowed for React `style` attributes and Mermaid's SVG styles; styles can't run code. Embeds are still checked against the allow list on the server. |
| D16 | Other headers? | **`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer` (kept), `Permissions-Policy` turning off camera, microphone, location, payment and USB, `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin`, and `Strict-Transport-Security: max-age=31536000` only when `APP_BASE_URL` is `https://`. File downloads also keep their own `Content-Disposition`, and get `Content-Security-Policy: sandbox` and `default-src 'none'`.** | Common good practice. A sandboxed download can't run script even if a browser renders it. |
| D17 | CSP violation reports? | **None sent. Browser tests fail on any violation in the console.** | A report address would be a new route without sign-in, which `README.md` 1 doesn't allow. Tests cover the screens instead. |

### Database user

| ID | Question | Recommendation | Reason |
|---|---|---|---|
| D18 | Roles? | **Two roles. `scribehall_owner` owns the schema and runs migrations, seeds and the backup and restore scripts. `scribehall_runtime` is used by both processes and the other commands: not a superuser, no `CREATE`, `SELECT`, `INSERT`, `UPDATE`, `DELETE` on tables, but only `SELECT` and `INSERT` on `audit_events`, and no `TRUNCATE` anywhere.** | Phase 1 D5. The app can no longer switch off the audit triggers or delete audit rows, even through a bug. |
| D19 | Set up how? | **`npm run db:roles`, idempotent, run with `MIGRATION_DATABASE_URL` after `db:migrate`. It creates or updates `scribehall_runtime` with the password from `DATABASE_URL` and applies the grants. New installs set `POSTGRES_USER=scribehall_owner`. For your local database, the completion report gives the commands to move to the two roles without losing data.** | Role passwords can't go in migrations. Re-running after each migration covers new tables. |
| D20 | Tests? | **The integration setup recreates `scribehall_test` as the owner, migrates, runs `db:roles`, then tests connect as the runtime role. An integration test checks that the runtime role can't update, delete or truncate audit rows, or drop a trigger. CI uses the same two roles.** | Any query needing more than the runtime role has fails in tests, not production. |

### Backups (14.4)

| ID | Question | Recommendation | Reason |
|---|---|---|---|
| D21 | What's in a backup? | **A folder: `database.dump` (`pg_dump` custom format), `files/` with every stored object the dump refers to (from `stored_objects` and profile photos), and `manifest.json` (time, migration number, Auralith Knowledge Hub version, counts and a SHA-256 for each file). `APP_SECRET` and `.env` are not included; the guide says to keep them separately.** | One folder holds what restoring needs, and checksums show it is whole. Without `APP_SECRET`, two-step secrets can't be read, so it is kept apart on purpose. |
| D22 | Commands? | **`npm run backup -- --to <folder>`, `npm run backup:verify -- --from <folder>` (checksums and the dump's table of contents) and `npm run backup:restore -- --from <folder>`, which refuses a database that already has tables and a file store that isn't empty. Files are read and written through `FileStorageService`, so disk and S3 work the same and a backup from disk can be restored to S3.** | Works on every supported setup, and can move an installation from disk to S3. Refusing non-empty targets prevents overwriting a live installation. |
| D23 | Consistency? | **The dump is taken first, in one snapshot, then the files it refers to are copied. C3's 24-hour delay keeps those files in place meanwhile. The web process may keep running.** | No downtime for a backup, and no file the dump refers to is missing. |
| D24 | `pg_dump` and `pg_restore`? | **PostgreSQL 17 client tools from `PATH`, or `POSTGRES_BIN_DIR`. The guide shows how to install them on Windows, Ubuntu and Amazon Linux. CI installs them.** | They are the reliable way to dump PostgreSQL. The version must match the server. |
| D25 | Encryption and schedule? | **Not built in. `docs/Backups.md` explains: run it daily from the system's scheduler (Task Scheduler, cron or systemd), keep copies off the machine, encrypt them at rest, test a restore every quarter, and that removed versions (5.5) and purged pages stay in older backups until those expire.** | Operators already have tools for scheduling and encryption. The guide is part of 14.4's "documented". |
| D26 | Tests? | **An integration test that fills a database with every kind of content, backs it up, restores into a second database and a second file store, and checks every table's row count, every stored object's bytes and that a restored page opens. Also: a corrupted file fails `backup:verify`, and restore refuses a non-empty target. Runs in CI.** | 14.4 says "tested". A restore that has never run isn't a backup. |

### General

| ID | Question | Recommendation | Reason |
|---|---|---|---|
| D27 | Tables? | **`organizations.trash_days` integer 30 to 365, default 90 (D8), and the two audit indexes (D6). One generated migration. The outbox gets no new column; `files.object-released` is written with its existing "available at" time set 24 hours ahead (C3).** | Smallest change. Roles are applied by `db:roles`, not a migration (D19). |
| D28 | Packages? | **None new.** | Everything here uses Node, Next.js, Drizzle and the PostgreSQL client tools. |

## Tables

`organizations.trash_days`; indexes on `audit_events` (D6, D27). One generated migration.

## Commands and queries

New: `auditing` (list events, export events, labels), `rate-limit` infrastructure, `proxy.ts`, `cli/db-roles.ts`, `cli/backup.ts`, `cli/backup-verify.ts`, `cli/backup-restore.ts`, two admin screens and the CSV route. Changed: `permissions` (`audit.view`, `sbu.view-audit`), organization settings (trash days), page and file trash cleanup (read the setting), `files.object-released` (delay), `run-action.ts` and route handlers (limits), the collaboration server (connection limit), `src/config/` (`MIGRATION_DATABASE_URL`, `TRUSTED_PROXY_HOPS`, `RATE_LIMITS`, `POSTGRES_BIN_DIR`), `.env.example`, `docker-compose.yml`, CI, `README.md` 11 (setup steps).

## Security rules

- The audit list and export are new read paths: both filter by D1 and C2 and join the permission matrix, including that a restricted page's title never appears for an organization admin or SBU admin who can't view it.
- Audit details stay IDs and small values; nothing in this phase adds names, titles, addresses or content to audit rows.
- Rate limits never replace a permission check, and a limited request reveals nothing about the target.
- The runtime role can't change or remove audit rows.
- Backups contain everything, including content and password hashes: the guide says so and how to protect them. Scripts never print secrets or content.

## Out of scope

Deleting audit rows (C1), network addresses in audit rows, alerts or emailed security reports, CAPTCHAs, encryption inside the backup scripts, backups started from the app (14.4 says scripts; "backups in the app" is Later), point-in-time recovery, recording photos in `stored_objects`, production Compose, TLS and the AWS guide (Phase 19), load testing (Phase 18).

## Tests

- **Unit:** rate-limit windows and keys, network address with and without trusted proxies, CSP header building (nonce, collaboration address, embed sites), audit labels for every event, audit filter parsing, trash days validation, backup manifest checks.
- **Integration:** audit list and export filtering for organization admins, SBU admins and others, with hidden titles (matrix); keyset paging; D6 timing on generated rows; each limit in D11; trash days used by both cleanups; delayed release of bytes; runtime role privileges (D20); backup, verify and restore (D26).
- **Browser:** an organization admin and an SBU admin use the viewer, filter and export; every screen loads with no CSP violation in the console, including the editor with live editing, Mermaid and an embed; headers present on a page, a download and the sign-in screen; changing "Keep trash for".

## Validation checklist

- [ ] `npm ci`, lint, typecheck, build, `npm audit --omit=dev`
- [ ] Unit and integration tests, in PowerShell, as the runtime role
- [ ] Browser tests, with `next dev` and against the production build
- [ ] `db:generate` reports no changes after the migration
- [ ] Backup, verify and restore run end to end on disk and on the S3 test gateway
- [ ] Rules broken on purpose are caught by tests (an SBU admin seeing another SBU's events, a restricted title shown to an admin, an inline script, a runtime role allowed to delete audit rows, a limit not enforced)
- [ ] Measured: D6 on 1,000,000 rows
- [ ] Headers checked on the production build with `curl -I`
- [ ] CI passes after a push, otherwise reported as not run

## Required Phase Completion Report

`docs/Phase-17-Completion-Report.md`, with the same sections as before, the steps to move an existing database to the two roles (D19), and the measured D6 times.
