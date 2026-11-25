# Phase 3 Completion Report

**Status: accepted by the owner. Committed and pushed to GitHub (`dc7c045`).**

## Summary

SBUs, groups and spaces exist, and one definition decides what a person can do in a space. Organization admins create SBUs and appoint SBU admins. SBU admins manage members, groups and spaces, and invite people. Everyone active has a personal space. C1 to C5 and D1 to D21 were built as recommended, apart from the differences below.

## Environment

Node 26.13.0, PostgreSQL 17 (`postgres:17-alpine`), Windows 11. No new packages.

## Policies

- Space access is one SQL definition, `src/modules/permissions/space-access.ts`, used for single checks and for list filters.
- Hidden and missing spaces give exactly the same error. So do hidden and missing groups.
- Organization admins see no spaces, SBU groups or space names without access of their own.
- Giving yourself access through an SBU or organization group is audited, and those affected are told.
- Audit rows hold IDs and permission codes only, with the SBU where there is one.

## Differences from the plan

- **Finding people (C5):** everyone active administers their own personal space, so in practice everyone can search for active people, 10 at a time. They see names and email addresses. Limiting this would mean personal spaces couldn't be shared with people.
- **Renaming a space** needs SBU admin rights. A person who administers only that space could otherwise learn that a hidden space has a name.
- Personal spaces have no stored name. They show their owner's, so renaming and anonymizing need no extra step.
- An internal permission, `space.remove-access`, comes with administer and stays in archived spaces, for D11. It can't be granted.
- **An invitation link already handed over is cancelled when another SBU adds that person.** D16 covered only new links.
- Owners of personal spaces are also told when an organization admin joins a group that can open their space.
- Invited people appear as SBU members from the start, with no access until they accept.
- The permission matrix doesn't include a company-wide reader, a personal space owner or an invited person. Other integration tests cover them.

## Bugs found and fixed

- **Phase 2 bug:** a form submitted before the page's script loaded was refused with an error page, because browsers send no origin under the `no-referrer` policy. Submit buttons are now disabled until the page is ready, and a test covers it.
- Removing someone from an SBU also removed the admin's way to their remaining access (D13). Removal is now on the person's page, beside that list.
- `next dev` browser tests failed after an earlier run, because the killed server left a bad cache: 4 of 4 runs failed with it and 4 of 4 passed without it. The test server now clears it. Production and CI were not affected.

## Migrations

`0003_sbus_groups_spaces` adds six tables, `audit_events.sbu_id` and a notice kind. It is generated, was reviewed, and was applied over Phase 2 data. `db:seed` then created the missing personal space, once.

## Validation results

| Check | Result |
|---|---|
| `npm ci`, lint, typecheck, build | Pass |
| `npm audit --omit=dev` | 0 vulnerabilities |
| `db:migrate` and `db:seed` twice each, `db:generate` | Pass, no changes |
| Permission matrix | All 25 new commands and queries for 12 kinds of actor, as well as Phase 2's 26. Fails if one is added without an entry |
| Every page states its access | Pass, by browser test |
| Tests catch broken rules | Three rules were broken on purpose (archived spaces, cancelling handed-over links, hidden spaces). Each caused failures |
| No name in audit | Tested for access changes and anonymizing. Outbox payloads and audit details accept IDs and codes only, by schema |
| `POSTGRES_PASSWORD` and `APP_SECRET` in any file git would add | Not found |
| CI | Pass, as reported by the owner |

## Tests executed

| Suite | Result |
|---|---|
| Unit | 109 passed |
| Integration | 840 passed |
| Browser, `next dev` | 20 passed |
| Browser, production build (CI mode) | 20 passed |

Tests ran in PowerShell.

## Files changed

`src/app/`, `src/components/`, `src/db/`, `src/http/page-data.ts`, `src/modules/`, `drizzle/migrations/`, `tests/`, `playwright.config.ts`, the roadmap (1.9 moved to Phase 3) and the Phase 3 plan.

## Risks

- An organization admin can still add another person to an SBU or organization group. That is audited, but looks like normal work (C2).
- The search in C5 lets any signed-in person confirm who has an account.
- SBU admins adding someone by email learn whether that address has an account.
- **Still undecided by the owner, and not recorded:** C3 of Phase 2 (admin impersonation) and DEV-001 (4 moderate findings in development dependencies). Recommendation: accept both.

## Remaining issues

- Speed with many spaces and people was not measured. Phase 18 covers load.
- Phase 4 adds page rules to the engine, and access requests. Phase 5 tells the collaboration process about changes.
- From earlier phases: uncaught errors bypass the logger (Phase 5), a production migration runner (Phase 19), a separate database user (Phase 17), HTTPS cookies and a real SMTP server untested, Ctrl+C on `npm run dev` untested, confirm the GitHub repository is private.

## Next-phase readiness

Ready to plan Phase 4 after owner review.
