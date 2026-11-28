# Phase 14 Completion Report

**Status: approved by the owner, 2026-11-27. Committed in `12855d0`; GitHub Actions passed.**

## Summary

A page can move to another space with every page below it, keeping its restrictions (2.4, 2.10), and can be copied into another space (2.5, 1.8). SBU admins archive and reactivate their spaces. Organization admins permanently delete archived spaces, SBU or personal, without seeing what is in them (1.5, 1.11). A space moves to another SBU once an admin of each SBU agrees and an organization admin carries it out (1.6). A space is copied into an SBU once that SBU's admin accepts, taking only what the asker can view (1.10). C1 to C5 and D1 to D30 were built as approved, apart from the differences below. One speed goal was missed (D28, space copy).

## Environment

Node 26.13.0, PostgreSQL 17 (`postgres:17-alpine`), Versity S3 Gateway 1.11.0 for tests, Windows 11, Chromium. No packages were added.

## Policies

- **The contract changed for C1.** `README.md` 7.2 and `CLAUDE.md` now allow "the purging of every page of a permanently deleted space (1.5)". Deletion purges each page through the same code as purging a trashed page, so the append-only trigger has no new way past it. MOVE-001 (C4) is recorded in `docs/accepted-risks.md`.
- **Two new permissions** (D25). `sbu.manage-spaces` is held by SBU admins only, and covers archiving, reactivating, asking for and approving moves, and accepting copies. `spaces.manage` is held by organization admins, and covers listing archived spaces and spaces in a move, deleting, and carrying out moves. Neither gives any access to content. A new `sbusWith` in the permissions module filters lists by SBU permission, so nothing outside it checks the SBU admin role.
- **A deleting space gives nobody anything.** `spaceAccess` now grants archived permissions only to `archived` spaces, not to every non-active one. From the moment deletion starts, the space and its pages are "Not found or no access" for everyone, and missing from every list.
- **Moving a page to another space** (`src/workflows/move-page.ts`) needs `page.delete` on the page, edit on every page below it (otherwise "Some pages below this one can't be moved by you", C4), and create permission where it goes. Both spaces are locked in ID order. One statement changes the space of the whole tree, so a parent and child are never in different spaces. Restrictions inherited from ancestors left behind become kept restrictions on the moved page, so nobody gains access except through the target space's grants. Trashed pages below stay in the source space's trash, at its top level. Old addresses of published pages redirect to the new ones for people who may view them. An owner who can't edit a page in its new space is replaced by the mover, audited as `pages.owner-changed`. Live editors are rechecked by the existing trigger and disconnected if they lost access.
- **Title clashes** are shown before moving. The organize screen asks for a new title for each clashing page, as restoring from the trash does (2.12).
- **Copying a page to another space** keeps its title when it is free there, and otherwise uses "Copy of", as within a space. Copies stay unpublished drafts with their view restrictions (C5).
- **Space moves** (`src/workflows/move-space.ts`) end the grants to the old SBU and its groups, give the new SBU view, comment and edit (10.3), and keep grants to people, organization groups, other SBUs and everyone. Space templates go with the space. A name used in the target SBU is refused until the approver or the organization admin changes it.
- **Space copies** (`src/workflows/copy-space.ts`) need `space.export` on the source, which also works for an archived space. When the copy is accepted, the system checks again that the asker is active and can still export. The copy is a new space with the SBU's defaults. Each published page becomes version 1 of its copy, with the note "Copied from another space". Pages never published are copied as drafts. Labels, view restrictions, space templates and the files used in the content are copied. History, comments, watches and favorites are not. Up to 2,000 pages, in one transaction with an idempotency key.
- **Deletion** (`src/workflows/delete-space.ts`) needs an archived space and its name typed to confirm. One transaction marks it `deleting` and cancels its open requests. A new worker task runs every minute and purges up to 40 batches of 50 pages, one transaction per batch, then removes what refers to the space and the space itself. It carries on where it stopped after a restart.
- **Organization admins see names and counts only** (C2): on `/admin/spaces` (archived spaces) and on `/space-requests` (moves). The tests check that no page title reaches them.
- **Audit** records the events in D27 without names or titles. `pages.moved` gains the two space IDs. `spaces.moved` is recorded under the SBU that now owns the space. `spaces.deletion-started` holds the page count, because the worker purges over several runs.

## Differences from the plan

- **Copies take only the files their content uses**, as Phase 7 decided for every copy. A file only in a page's file list stays with the original. D22 said "files used", so this matches it, but you may have expected every file.
- **In a space copy, each copied page is owned and published by the asker**, and its `pages.copied` and `files.copied` audit events name the asker. `spaces.copy-accepted` and `spaces.copied` name the admin who accepted. The pages are the asker's copy, and what they could view decided what was copied.
- **A move is approved at once when its asker also administers the target SBU.** D21 said this only for copies. I applied it to moves for consistency. An organization admin still has to carry it out.
- **Carrying out a space move takes no idempotency key.** A repeat after it is done gets a conflict and changes nothing. `README.md` 7.5 asks for keys on retryable moves. **This may not be what you want.** Adding a key is small.
- **An archived space's archive date and archiver are unknown if it was archived before this phase.** Only leavers' personal spaces were archived before, and the columns are new. The migration does no backfill. The screen shows the date only when it is known.
- **A person reactivated while their old personal space is being deleted** gets a new one only when the deletion finishes, a few minutes later.
- **Screens.** Choosing a target space on the organize screen is a separate step (`?to=`), which then shows parents, a preview of the move and any title clashes. The header shows "Space requests (n waiting)" only when something waits, and Home links to "Space moves and copies" for everyone. Accepting a copy goes to the new space with a server redirect, because refreshing the list removes the form. The settings screen says "This space is archived, so it is read only" next to Reactivate.
- **New helpers outside the plan's list.** `requirePlacement` and `lockSpaces` (permissions module), `writeAuditEvents` (many events in one statement), `copyPageRow`, `publishCopy` and `purgePageRow` (parts of the new workflows), and `space-rows.ts` (creating an SBU space with its default grants, shared by creating, moving and copying).

## Incidents

- **The first timed page move took 4.9 seconds**, over the 3-second goal. It wrote each page's old address, freed each slug and wrote each audit event one statement at a time. Batching them, and checking owners once per owner, brought it to 0.76 seconds. The tests passed before and after.
- **Two retries were refused.** Repeating a finished page move with the same key was refused, because the mover can't delete the page in its new space. Repeating an accepted copy gave a conflict. Both now return the stored result, and integration tests cover them.
- **My first integration tests expected four wrong results**: files in a page's list being copied, "forbidden" before a move was approved (it is a conflict), the asker viewing 5 pages instead of 4, and an editor not seeing a copied draft. The code was right each time. The expectations were corrected.
- **The first full integration run had 2 failures**: the page matrix needed the new exported helpers listed, and the list of tables needed `space_requests`.
- **Under `next dev`, browser tests timed out** on screens compiled for the first time. `moves.spec.ts` got a 240-second limit, and so did the accounts test that opens every screen, which the three new screens pushed past 90 seconds. That run had 96 passed, 1 failed and 9 not run. A rerun of `accounts.spec.ts` passed all 11.
- **Browser tests found that forms vanish with their messages** when the list or section they are in refreshes (archive, approve, accept, delete). The tests now check what changed instead, and two screens changed as described above.
- **PowerShell added a byte order mark** to `README.md`, `CLAUDE.md` and the plan when I edited them. It was removed at once, and the diffs show only the intended lines.
- **The first run of the break script stopped at once.** `$ErrorActionPreference = 'Stop'` treated npm's notice as an error. The file it had changed was restored by the script's `finally` block, and I checked it.
- **A timing script** was run from `tests/helpers/` and then deleted. `git status` shows no leftovers.

## Migrations

`0019_space-moves-copies.sql`, generated and reviewed. It:
- adds `space_requests`, with checks on its kind, status, name length, approval and closing columns set together, a move's two SBUs differing, and a copy's new space only when done, plus a unique index allowing one open move per space;
- adds `deleting` to the space status check, and `archived_at`, `archived_by_user_id`, `deletion_requested_at` and `deletion_requested_by_user_id`, with checks that an active space has no archive date and that the deletion columns are set exactly when deleting.

No custom SQL. It was applied to the test database from empty, and over the development database's Phase 13 data: 20 migrations, with its 2 pages and 6 versions intact.

## Validation results

| Check | Result |
|---|---|
| Lint, typecheck, build | Pass. `npm ci` was not rerun, as no packages changed |
| `npm audit --omit=dev` | 0 vulnerabilities |
| `db:generate` | No changes |
| Permission matrix | `space-move-matrix.test.ts`: 20 operations for 12 kinds of actor, 253 tests in all. It fails if an exported function of the new modules and workflows is added without an entry. It also checks that each signed-in actor sees only the space requests they take part in, that organization admins see names and counts of archived spaces but never page titles, and that hidden and missing pages give the same error on a move. `listPlacementSpaces` joined `space-matrix.test.ts` |
| Every page states its access | `/admin/spaces`, `/space-requests` and `/spaces/[spaceId]/copy` are in the check over every screen, which passes |
| Rules broken on purpose | 12 breaks, all caught in the end. A deleting space keeping archived access; ignoring pages below that can't be edited; dropping inherited restrictions; edit instead of delete; keeping an owner who can't edit; a space move keeping the old SBU's grants; a copy taking pages the asker can't view; a copy not rechecked on acceptance; anyone listing archived spaces; archiving leaving moves open; everyone seeing every request. One break, letting target SBU admins carry out a move, was missed at first: the command refuses them anyway, but the list would have offered them the button. A test of the steps each person is offered now catches it |
| Measured (D28), on the Phase 11 data set plus the spaces measured | Moving a 500-page tree to another SBU's space: 0.76 s (goal 3 s). **Copying a 2,000-page space: 135 s (goal 60 s, missed).** Deleting a 10,000-page space: 10.2 minutes of worker time in 201 batches (goal 30 minutes) |
| No page content, titles or space names in audit, outbox or logs | Pass, tested for space events, `pages.moved` and moved and copied page titles |
| `POSTGRES_PASSWORD` and `APP_SECRET` in any file git would add | Not found |
| CI | GitHub Actions passed on `12855d0`, as reported by the owner |

## Tests executed

| Suite | Result |
|---|---|
| Unit | 569 passed |
| Integration | 4,473 passed, 1 skipped (real ClamAV), on the final full run after the last code change |
| Browser, production build (CI mode) | 106 passed. `moves.spec.ts` passed again (6 of 6) after the last change |
| Browser, `next dev` | 96 passed, 1 failed (timeout) and 9 not run. Rerun of `accounts.spec.ts`: 11 passed. `moves.spec.ts`: 6 passed after the last change |

Tests ran in PowerShell. New: `src/workflows/move-copy-rules.test.ts` (unit), `tests/integration/spaces/moves-copies.test.ts` and `tests/integration/permissions/space-move-matrix.test.ts` (integration), `tests/e2e/moves.spec.ts` (browser). Changed: the page, space and migration tests' lists, and the accounts screen list.

## Not tested

- A space copy larger than 2,000 pages being refused. The limit is a constant checked before anything is written, and no test builds that many pages.
- Deletion on S3. It releases stored files through the same code as purging a page, which the file tests cover on S3.
- Screen readers, browsers other than Chromium, and real phones.

## Files changed

- `src/workflows/` (new): `move-page.ts`, `move-space.ts`, `copy-space.ts`, `delete-space.ts`, and their rules and unit test.
- `src/modules/spaces/`: `space-status.ts`, `space-requests.ts`, `space-request-rules.ts`, `space-admin.ts` and `space-rows.ts` (new), and `spaces.ts` and `personal-spaces.ts`.
- `src/modules/permissions/`: `space-access.ts`, `page-access.ts`, `sbu-access.ts`, `organization-permissions.ts`.
- `src/modules/pages/pages.ts` and `trash.ts`, and `src/modules/auditing/`.
- `src/db/schema/` (spaces, space requests), `drizzle/migrations/`, `src/infrastructure/outbox/worker.ts`.
- `src/app/`: three new screens (`/admin/spaces`, `/space-requests`, `/spaces/[spaceId]/copy`) and their actions, and the home, space, space settings and organize screens. `src/components/signed-in-page.tsx`, `src/http/page-data.ts` and `unread.ts`.
- `README.md` 7.2, `CLAUDE.md`, `docs/accepted-risks.md` (MOVE-001), the Phase 14 plan and this report.

## Risks

- **A large space copy holds locks for minutes.** A 2,000-page copy runs about 2 minutes in one transaction. Meanwhile it holds the source space's lock and the target SBU's lock, so publishing and tree changes in the source space, and creating spaces in the target SBU, wait for it. Each page goes through the full publish path, about 30 statements. Your options: accept it, since copies are rare; lower the limit to about 800 pages; or batch the publish steps for copies, a larger change to shared code.
- **One unpublishable draft stops a whole copy.** If a never-published page's draft is invalid, as when the live document can't be read, the copy is refused and nothing is made.
- **Restrictions can name the old SBU's groups.** After a move or copy, a restriction may name a group of the old SBU, which the new space's admins can't manage. Such a group still excludes everyone else, and the restriction can be removed.
- **Requests have no email.** A request waits until someone opens the app (D20).

## Remaining issues

- D28 for space copies was missed. It needs your decision (Risks).
- Whether carrying out a space move should take an idempotency key (Differences).
- The `next dev` timeouts on first compiles keep growing as screens are added.
- From earlier phases: the SBUs-on-profile question from Phase 13, the `next dev` compare test that fails at random, and the editor's `commands` error.

## Next-phase readiness

Phase 15 (import and export) can export moved and copied pages as they are, since everything follows page IDs. Exports must leave out deleting spaces, which the access rules already do. Importing into a space can reuse `requirePlacement` and the title clash rule.
