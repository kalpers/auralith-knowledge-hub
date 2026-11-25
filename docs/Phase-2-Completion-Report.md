# Phase 2 Completion Report

**Status: built 2026-11-24, awaiting owner review. Committed and pushed to GitHub (`cfa9950`).**

## Summary

People can be invited, sign in with an optional second step and manage their account. Organization admins can manage users and settings. Email goes out through the outbox worker in the web process. C1 to C6 and D1 to D20 were built as recommended, apart from the differences listed below.

## Environment

Node 26.13.0, PostgreSQL 17 (`postgres:17-alpine`), Windows 11. Added `next-auth` 4.24.15, `nodemailer` 10.6.1, `otpauth` 9.6.0, `uqr` 0.1.3, and for tests `smtp-server` 3.21.7 and `@types/nodemailer` 8.0.2.

The local `.env` now has a generated `APP_SECRET`.

## Policies

- Every command and query checks the actor's status, session, two-step requirement and permission in its own transaction.
- Failed sign-ins look the same whatever the reason. Attempts are counted before the password is checked, so simultaneous guesses can't exceed the limit.
- Tokens, recovery codes and passwords are stored only as hashes. Two-step secrets are encrypted and bound to their user.
- Links are made at delivery. No token reaches the outbox, audit or logs.
- Admins get no way to see content. Reset links and two-step removal tell the user.

## Differences from the plan

- **Attempts during a lock are not audited.** The lock is. Otherwise anyone could fill the append-only log.
- Deactivating someone also removes their administrator role, so reactivating doesn't restore it.
- Users are also told when an admin changes their email address, and when their password is reset.
- Public reset requests send at most one email per account every 5 minutes.
- Ended and expired sessions are deleted after 30 days.
- With email off, emails already queued wait until it is on again.
- C6: the runtime check and the worker's import are together in `src/config/startup.ts`. With only the check there, the build worked but gave four warnings.
- The common-password list holds 46,045 entries. Entries containing `@` were left out because they may be email addresses.

## Migrations

`0002_accounts` adds the seven planned tables, `organizations.require_two_step` and the two `actor_user_id` foreign keys. It is generated, was reviewed, and was applied over Phase 1 data. PostgreSQL shortens one long constraint name, with a harmless notice.

## Validation results

| Check | Result |
|---|---|
| `npm ci`, lint, typecheck, build | Pass, no build warnings |
| `npm audit --omit=dev` | 0 vulnerabilities |
| `db:migrate` twice, `db:seed`, `db:generate` | Pass, no changes |
| Permission matrix | Covers all 26 protected commands and queries for 8 kinds of actor, and fails if one is added without an entry. Server actions are covered through the commands they call |
| Pages | A browser test fails if a page is added without stating its access |
| Outbox, audit, links and logs hold no token | Checked in the invitation email test |
| Worker in the production web process | Delivered an email to a local test server |
| `POSTGRES_PASSWORD` and `APP_SECRET` in any file git would add | Not found |
| CI | Pass, as reported by the owner |

## Tests executed

| Suite | Result |
|---|---|
| Unit | 97 passed |
| Integration | 304 passed |
| Browser, `next dev` | 10 passed |
| Browser, production build (CI mode) | 10 passed |

Tests ran in PowerShell. Browser testing found one bug, now fixed: opening a second link on the same link page did nothing.

## Not tested

- HTTPS, where the cookie is `Secure` with a `__Host-` name.
- A real SMTP server with TLS and a password. Refusing a server without TLS was tested.
- `npm run admin:recover` as a command. The function behind it was. `admin:create` was run as a command.
- Scanning the QR image with a phone. Codes were made from the key.

## Files changed

`src/app/`, `src/cli/`, `src/components/`, `src/config/`, `src/db/`, `src/http/`, `src/infrastructure/`, `src/instrumentation.ts`, `src/modules/`, `drizzle/migrations/`, `tests/`, `next.config.ts`, `package.json` and the lock file, `.env.example`, the CI workflow, `README.md`, `CLAUDE.md`, the roadmap, the Phase 2 plan, and the status lines of the Phase 0 and 1 reports. `tests/e2e/start-page.spec.ts` was replaced.

## Risks

- **Impersonation by an admin (C3).** Without email, an admin who signs in as a user could dismiss that user's notices. The audit log still shows the link. If an admin changes the email address first, emailed notices go to the new address, because the outbox holds IDs only. Two-step sign-in protects a user only until an admin removes it, which is audited. Please decide whether this is an accepted risk.
- Someone who knows an address can lock that account for a time (D4). Limits per network address are in Phase 17.
- A password that is right but needs a code gets a different answer from a wrong one, as two-step sign-in usually does.
- Auth.js 4 is an older release line. Our code uses it only for sign-in, sign-out and the cookie.
- Node marks its Argon2 functions as newer than the rest of its crypto module. Stored settings would allow another implementation.
- **DEV-001 still needs owner approval** and is not recorded: 4 moderate findings in development dependencies. Recommendation: accept.

## Remaining issues

- Phase 3 adds SBU admin invitations and archives the personal space on deactivation.
- From Phase 1: uncaught errors bypass the logger (Phase 5), a production migration runner (Phase 19), a separate database user (Phase 17).
- From Phase 0: confirm the GitHub repository is private; Ctrl+C on `npm run dev` is untested.

## Next-phase readiness

Ready to plan Phase 3 after owner review.
