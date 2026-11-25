# Phase 2: Organization, Accounts and Sign-in Implementation Plan

**Status: approved by the owner, 2026-11-24 (C1 to C6 and D1 to D20 as recommended).**

## Purpose

People can be invited, sign in and manage their account, and organization admins can manage users and settings (13.1 to 13.6). There is no content yet.

## Starting state, checked 2026-11-24

- `main` is clean at `58d4a6e` and matches GitHub. CI passed, as reported by the owner.
- Tables: `organizations`, `audit_events`, `outbox_events`, `idempotency_keys`. Nothing runs the outbox dispatcher.
- There are no users, sign-in, permissions module or product screens.
- The accepted risk register is empty.

## Conflicts needing a decision

| ID | Conflict | Recommendation | Reason |
|---|---|---|---|
| C1 | 13.3 lets SBU admins invite into their own SBU, but SBUs arrive in Phase 3. | **Build organization admin invitations now.** Phase 3 adds SBU invitations, and the roadmap says so. | Avoids placeholder SBU tables. |
| C2 | Every protected request must use the `permissions` module, which the roadmap puts in Phase 3. | **Create it now with organization permissions only.** Phase 3 adds spaces, SBUs and groups. | Otherwise Phase 2 would check role names, which the rules forbid. The permission matrix test also starts here. |
| C3 | Organization admins get no automatic content access (`README.md` 6), but a reset link (13.4) lets an admin set someone's password and sign in as them. | **Keep admin links, but email the user when one is made if SMTP is set up, show a notice at their next sign-in, audit it, and never let a password reset remove two-step sign-in.** Removing two-step is a separate action with the same audit and notices. Document the remaining risk. | 13.4 is approved and is needed without SMTP. This makes impersonation visible, but can't prevent it for accounts without two-step. |
| C4 | `README.md` requires Auth.js. Its Credentials sign-in supports only signed-token sessions, which can't be ended early, but deactivation must take effect at once. | **Keep Auth.js 4.24.15. The token holds a random session ID that is checked against a `user_sessions` table on every request.** | Keeps the contract and gives immediate sign-out. The alternative is our own sessions without Auth.js, which needs a `README.md` change. |
| C5 | Auth.js 4 expects `nodemailer` 7, which has high-severity advisories. `nodemailer` 10.6.1 has none, but npm refuses the two together. | **Use `nodemailer` 10.6.1 with an npm override scoped to `next-auth`.** | Auth.js loads nodemailer only for its Email provider, which we don't use. `npm audit --omit=dev` stays clean. |
| C6 | Outbox startup in Next.js normally reads `process.env.NEXT_RUNTIME` outside `src/config/`. | **Read it through a helper in `src/config/`.** If the build can't work that way, stop and ask. | Keeps the rule without an exception. |

## Decisions for the owner

| ID | Question | Recommendation | Reason |
|---|---|---|---|
| D1 | Password storage? | **Argon2id from Node's built-in crypto** (19 MiB, 2 passes), with the settings stored beside each hash and at most 4 hashes at once. | No package needed; confirmed working on Node 26.13.0. Stored settings allow later strengthening. |
| D2 | Password rules? | **12 to 128 characters.** Refuse the common-password list, the user's email address and name, and the product name. No forced mix of character types or expiry. | 13.4. Length and a list work better than composition rules. |
| D3 | Common-password list? | **A fixed copy from SecLists (MIT)**, the entries of 12 or more characters from its top-million list, kept in the repository with its license. | Works offline. It is a download, so it needs your approval. Alternative: a smaller list written for the project. |
| D4 | Lockout? | **5 failures lock an account for 15 minutes, doubling to at most 24 hours** until a successful sign-in or reset. Wrong two-step codes count. Admins can unlock. Unknown addresses behave the same. | 13.4. Temporary locks limit how far someone can block another person. Limits per network address wait for Phase 17. |
| D5 | What do sign-in failures say? | **One message for a wrong password, unknown address, locked or deactivated account**, with equal hashing work. Reset requests always give the same answer. | Reveals nothing about who has an account. |
| D6 | Session length? | **7 days without use, 30 days at most.** Ended by sign-out, password change (other sessions), reset, deactivation and two-step removal. | Suits daily use. Users can also sign out everywhere. |
| D7 | Links? | **Random 256-bit tokens, stored only as SHA-256, single use.** Invitations last 7 days, emailed resets 1 hour, admin links 24 hours. A new link cancels the previous one of its kind. The token is in the URL fragment and posted by the page. | A database leak reveals no usable link. Fragments stay out of server logs and referrer headers. |
| D8 | How is an emailed link made? | **The outbox holds the user ID and purpose. The handler makes the link at delivery**, and a retry replaces it. | `README.md` 7.9 and the Phase 1 plan. |
| D9 | Admin-made links? | **Shown once on screen**, never logged or stored in readable form. | 13.2 and 13.4. |
| D10 | First administrator? | **`npm run admin:create -- --email --name` prints a one-time setup link.** It refuses if an active admin exists. `admin:recover` makes a reset link for an existing admin and can remove their two-step. Both are audited. | 13.1. No password is typed into a command line. Recovery needs server access. |
| D11 | Two-step? | **6-digit time-based codes, with 10 single-use recovery codes stored hashed.** A code can't be reused. Secrets are encrypted with AES-256-GCM using a key from `APP_SECRET`. | 13.5. An unencrypted secret in a backup would defeat it. |
| D12 | Admins require two-step? | **At next sign-in, users without it can only set it up or sign out.** Turning on the requirement applies to existing sessions at once. An admin must have it set up before requiring it. | 13.5. Prevents an admin locking themselves out. |
| D13 | Secrets? | **`APP_SECRET`, at least 32 random bytes, required. Separate keys are derived for sessions and two-step.** Losing it signs everyone out and needs two-step set up again. | One value to configure and back up. |
| D14 | SMTP settings? | **Environment variables, not a screen.** Absent means email is off and admins use links. TLS is required unless the host is loopback. Settings show only on or off and a test-email button. | Keeps SMTP credentials out of the database. |
| D15 | Where does the outbox worker run? | **The web process**, every 5 seconds, with hourly cleanup. | Phase 1 D9. A worker fault can't disconnect editors. |
| D16 | Organization permissions? | **`organization.manage-settings`, `users.view`, `users.invite`, `users.manage`, `organization.manage-admins`**, held through an `admin` assignment. The last active admin can't be removed or deactivated. | The mapping is in one place. Code checks only permissions. |
| D17 | Can ordinary users see the user list? | **No.** Admins only, with email addresses. | Nothing needs it until sharing and mentions. |
| D18 | Deactivate and anonymize? | **Deactivation ends sessions and links at once and can be reversed. Anonymizing is for deactivated users only, can't be undone, replaces the name with "Former user" and removes the email address, password and two-step data.** | 13.6. The row and ID stay, so work and audit keep their references. Phase 3 adds archiving the personal space (1.9). |
| D19 | Email addresses? | **Trimmed, lowercased and unique. Admins change them; users can't.** | Address changes are an account-takeover route. Users change their own name. |
| D20 | Packages? | **`next-auth` 4.24.15 (ISC), `nodemailer` 10.6.1 (MIT-0), `otpauth` 9.6.0 and `uqr` 0.1.3 (MIT). Development: `smtp-server` 3.21.7 (MIT-0), `@types/nodemailer`.** | Licenses read from npm today. `uqr` draws the setup code on the server, so the secret goes to no outside service. |

## Tables

| Table | Purpose |
|---|---|
| `users` | Email, name, status (`invited`, `active`, `deactivated`, `anonymized`), password hash, failures and lock time, version |
| `organization_role_assignments` | User and role |
| `user_sessions` | User, hashed session ID, last use and expiry times |
| `account_links` | User, purpose (`invitation`, `reset`), hashed token, creator, expiry, use and cancel times |
| `two_step_credentials` | Encrypted secret, confirmed time, last accepted time step |
| `two_step_recovery_codes` | Hashed code, used time |
| `account_notices` | Security notices shown at the next sign-in (C3) |

`organizations` gains `require_two_step`. `audit_events` and `idempotency_keys` gain the `actor_user_id` foreign key.

## Screens

Sign in, two-step, accept invitation, request and complete a reset, my account (name, password, two-step, sessions), users (list, invite, user details), organization settings. Plain and accessible; Phase 16 handles appearance. The start page becomes a signed-in page with no content, and its health display goes; the health endpoints stay.

## Security rules

- Authorization runs in every page, action and route on the server. A proxy redirect, if used, is never the check.
- Server actions and routes check the request origin. Cookies are `HttpOnly`, `SameSite=Lax`, and `Secure` when `APP_BASE_URL` is HTTPS.
- Return addresses after sign-in must be local paths. Links use `APP_BASE_URL`, never the request's host header.
- Account and link pages are not cached and send `Referrer-Policy: no-referrer`.
- Passwords, tokens, codes and secrets are never logged, audited or put in the outbox.
- Audit: sign-in, failure (known accounts only), lock, unlock, sign-out, invitation, acceptance, link creation, reset, password, email, name, two-step, role, deactivation, reactivation, anonymizing and settings changes.

## Out of scope

SBUs, groups, spaces, SBU invitations, personal spaces, content permissions, notification preferences, profiles and photos (Phase 13), SSO, network rate limits and the audit viewer (Phase 17), collaboration sign-in (Phase 5).

## Tests

- **Unit:** password rules, lockout delays, time-based codes against the RFC 6238 test values, encryption tampering, link expiry, safe return paths, permission mapping, configuration.
- **Integration:** each command's success, refusal, audit and rollback; the first permission matrix over every Phase 2 read and command (anonymous, invited, user, admin, deactivated); single use of links and codes when used simultaneously; session ending; lockout under simultaneous attempts; two admins removing each other at once leaves one; email through a local SMTP server, including retry and no token in the outbox, audit or logs; admin commands.
- **Browser:** first admin setup, invite and accept, sign in and out, reset, two-step set up and use, required two-step, deactivation ending a live session, and a non-admin refused admin pages.

## Validation checklist

- [ ] `npm ci`, lint, typecheck, build, `npm audit --omit=dev`
- [ ] Unit and integration tests, in PowerShell
- [ ] Browser tests, with `next dev` and against the production build
- [ ] `db:generate` reports no changes; migrations reviewed and applied over Phase 1 data
- [ ] Every page, route and action appears in the permission matrix
- [ ] Captured logs, audit and outbox rows hold no password, token, code or secret
- [ ] No secret is in the repository; `.env.example` is updated
- [ ] CI passes after a push, otherwise reported as not run

## Carried over

| Item | Needed for Phase 2? |
|---|---|
| DEV-001, asked in Phases 0 and 1 | Please decide: accept (recommended) or not. It doesn't block |
| `scribehall_app` is a PostgreSQL superuser | No, Phase 17 |
| Uncaught errors bypass the logger | The outbox worker must catch its own; the rest is Phase 5 |

## Required Phase Completion Report

`docs/Phase-2-Completion-Report.md`, with the same sections as before.
