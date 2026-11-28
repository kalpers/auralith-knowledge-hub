# Phase 14: Moving, Copying, Archiving and Deleting Across Spaces and SBUs Implementation Plan

**Status: approved by the owner, 2026-11-27. C1 to C5 and D1 to D30 as recommended.**

## Purpose

A page can move to another space with all its child pages, keeping its restrictions (2.4, 2.10), and can be copied into another space (2.5, 1.8). An SBU space can be archived, and an organization admin can permanently delete an archived space without gaining access to its content (1.5, 1.11). An organization admin can move a space to another SBU with approval from both SBUs' admins (1.6). A space can be copied into another SBU, leaving out pages the copier can't view, once the target SBU's admins accept (1.10).

## Starting state, checked 2026-11-27

- Phase 13 is accepted and committed (`b124c6f`, CI passed). The working tree is clean on `main` at `4add399`.
- Spaces are `sbu` or `personal`, and `active` or `archived` (`spaces.status`). Only a leaver's personal space is ever archived (Phase 3 C3, `spaces/personal-spaces.ts`). There is no command to archive an SBU space, and none to delete or move any space.
- An archived space gives only `space.view`, `space.export` and `space.remove-access` (`ARCHIVED_PERMISSIONS`). Search leaves archived spaces out by default.
- Organization admins see no spaces, not even their names (Phase 3 D9). SBU permissions are `sbu.*`, organization permissions are in `organization-permissions.ts`.
- `movePage` and `copyPage` (`pages/pages.ts`) work within one space only. Copies are unpublished drafts, keep the original's view restrictions (inherited ones as `kept`), copy files by sharing stored bytes, copy labels, and leave comments behind. Moves take an idempotency key. A copy is limited to 500 pages.
- `pages` has a composite key `(parent_id, space_id)`, so a parent and child are always in the same space, including in the trash. Slugs are unique per space, and old slugs (`page_slugs`) are kept per space and redirect.
- Everything else stored with a page (versions, drafts, files, comments, labels, search rows, tasks, watches, favorites, notifications, access requests, restrictions) refers to the page by ID, not to its space. Templates, watches, favorites and recent items can also refer to a space. Space templates refer to their space, SBU templates to their SBU.
- The `pages_live_access` and `spaces_live_access` triggers already tell the collaboration process when `pages.space_id` or `spaces.sbu_id` changes.
- Purging a trashed page (`pages/trash.ts`) deletes it and everything stored with it, using a transaction-local setting to pass the append-only trigger.
- Notifications always belong to a page (`notifications.page_id` is required).
- The last migration is `0018_verification-tasks-profiles.sql`.

## Conflicts needing a decision

| ID | Conflict | Recommendation | Reason |
|---|---|---|---|
| C1 | `README.md` 7.2 allows deleting versions only for a removed version (5.5) and a purged trashed page (2.13). Permanently deleting a space (1.5) must delete its pages' versions too. | **Deleting a space purges each of its pages exactly as purging a trashed page does, audited per page. Add to `README.md` 7.2: "and the purging of every page of a permanently deleted space (1.5)". Same wording in `CLAUDE.md`.** | No new way past the append-only trigger. The contract says what happens. |
| C2 | Phase 3 D9: organization admins can't see spaces, not even names. 1.5 and 1.6 have them delete and move spaces, which they must be able to name. | **Organization admins, through a new `spaces.manage` permission, see only archived spaces and spaces in a move request: name, SBU or owner, status, when and by whom archived, and counts of pages and files. Never page titles or content.** | The least they need to act. A count shows size, not content. |
| C3 | The roadmap's name says "deleting across spaces and SBUs", and the Phase 12 report expected SBU deletion here. No approved feature deletes an SBU, and Phase 3 D19 says SBUs can't be deleted. | **No SBU deletion in this phase. D19 stands.** | Building it would be a new feature without approval. |
| C4 | 2.10 refuses a move if the mover can't view and edit every child page. The refusal tells them a child exists that they can't view or edit. | **Refuse with "Some pages below this one can't be moved by you", never a count or title. Record it as accepted risk MOVE-001 if you approve.** | 2.10 requires the refusal. Only people who can edit the top page see it, like TITLE-001. |
| C5 | 1.8: "The admin of the SBU that owns the copy sets its permissions." Copies already keep the original's view restrictions (Phase 4), so a copy in another SBU arrives restricted. | **Keep restrictions on every copy. The receiving space's admins can remove them, as 10.6 already allows (audited, the owner told). The target space's grants decide everything else.** | Dropping them on copy would widen access without anyone choosing to. The receiving admins still decide. |

## Decisions for the owner

### Archiving and deleting spaces (1.5, 1.11)

| ID | Question | Recommendation | Reason |
|---|---|---|---|
| D1 | Who archives and reactivates an SBU space? | **SBU admins of the owning SBU, through a new `sbu.manage-spaces` (SBU admins only, not organization admins). Audited with the existing `spaces.archived` and `spaces.reactivated`.** Personal spaces stay as Phase 3: archived when the person leaves, reactivated when they return. | Only SBU admins create SBU spaces (1.1). A space admin loses `space.administer` once archived, so couldn't reactivate. |
| D2 | What does archiving change? | **Nothing new: an archived space is read only (view and export), as today. Archiving cancels the space's open move requests (D16). Shared pages stay readable (1.11).** | `README.md` 6. The existing rules already cover the rest. |
| D3 | Who deletes, and what may be deleted? | **Organization admins with `spaces.manage`, archived spaces only, SBU or personal. Personal spaces only once their owner is deactivated (always true while archived). They type the space's name to confirm.** | 1.5, 1.11. It can't be undone. |
| D4 | How does deletion run? | **One transaction marks the space `deleting` and records who asked. From then it gives nobody anything and is listed nowhere. The worker then purges its pages, 50 per transaction (C1), its templates, grants, watches, favorites, recent items and requests, and finally the space row. Audited as `spaces.deletion-started` and `spaces.deleted`, and `pages.purged` for each page.** | A space can hold 10,000 pages, too much for one transaction. It disappears at once and is removed safely after. |
| D5 | Pages outside the space that refer to it? | **Links, includes and "copied from" to its pages show as missing, as for any purged page. Old slugs of pages that moved out of it are deleted with it.** | The existing purge already clears `copied_from_page_id`. |
| D6 | Does a reactivated person get their deleted personal space back? | **No. They get a new, empty one.** | Deletion is permanent. |

### Moving pages between spaces (2.4, 2.10)

| ID | Question | Recommendation | Reason |
|---|---|---|---|
| D7 | Who may move? | **The mover needs `page.delete` on the page in the source space and create permission in the target: `space.edit`, or `page.edit` on the new parent. Every page below must be one they can view and edit (C4). Neither space may be archived.** | 2.10. |
| D8 | What goes with it? | **The page and every child page below it, with versions, drafts, files, comments, labels, tasks, watches, favorites, access requests and verification, which all follow by page ID.** Trashed pages below it stay in the source space's trash, at its top level. | 2.4. A trashed page can't be in another space than its parent (`pages_parent_fk`), and the mover can't see the trash. |
| D9 | Restrictions? | **Kept, including those inherited from ancestors left behind, which become kept restrictions on the moved page, as trashing does. The receiving space's admins can remove them (10.6). Groups in a restriction that belong to the old SBU stay listed and still exclude everyone else.** | 2.10. A move never widens access. |
| D10 | Title clashes? | **Every clashing page in the moved tree is listed, and the mover gives each a new title in the same dialog, as restoring does (2.12).** | 2.12. The mover can view all of them (D7). |
| D11 | Old addresses? | **The old slugs stay in the source space and redirect to the new address for people who can view the page, until a page there takes the slug (2.11).** | Bookmarks and shared links keep working. Links in content use page IDs and need nothing. |
| D12 | The page owner (Phase 13)? | **If the owner can't edit the page in the target space, the mover becomes owner, audited as `pages.owner-changed`.** | Otherwise access requests and reminders go to someone who can't act on them. |
| D13 | Live editors? | **Rechecked at once by the existing trigger. Editors who lose access are disconnected (4.5).** | `README.md` 3. |
| D14 | Audit and retries? | **`pages.moved` gains `fromSpaceId` and `toSpaceId`, one event for the top page and one per child. An idempotency key, as moves within a space have. Both spaces are locked in ID order.** | `README.md` 7.5. Locking in order avoids deadlocks. |

### Copying pages between spaces (2.5, 1.8)

| ID | Question | Recommendation | Reason |
|---|---|---|---|
| D15 | How does it differ from a copy within a space? | **Only in the target: the copier picks any space they can create in. Copies are unpublished drafts with files, labels and restrictions (C5), no comments, and "copied from" shown to people who can view the original (2.5). The 500-page limit stays.** | Reuses Phase 4's copy. 1.8: a copy has the content. |

### Moving a space to another SBU (1.6)

| ID | Question | Recommendation | Reason |
|---|---|---|---|
| D16 | Who takes part? | **An admin of the source SBU asks, naming the target SBU, which counts as the source's approval. An admin of the target SBU approves. An organization admin then carries it out. Any of them can decline, and the asker can cancel. Each step is audited. Only active SBU spaces can be moved. Personal spaces can't (1.7, 1.11).** | 1.6: the organization admin moves, with both SBUs' approval. |
| D17 | Are alternatives offered? | **The request screen first explains sharing with the other SBU (1.4) and copying the space (D21), with links to each.** | 1.6. |
| D18 | What changes on the move? | **The space's SBU. Grants to the old SBU and to its groups end. The new SBU gets view, comment and edit, as a new space does (10.3). Grants to people, organization groups, other SBUs and everyone stay. Space templates move with it. Pages, restrictions and old slugs are unchanged.** | 2.4: the receiving SBU sets the permissions. The old SBU's groups can't hold grants on another SBU's space (Phase 3 D6). |
| D19 | A name already used in the target SBU? | **The asker proposes the name. The target admin or the organization admin can change it. The move is refused while it clashes.** | Space names are unique per SBU. |
| D20 | How are people told? | **In-app lists only: "Space requests" on the SBU admin screen and on a new organization admin screen, with a count in the header for people with requests waiting. No email or notices.** | Notices belong to a page. Requests are rare at 10 to 100 people. Email can come later. |

### Copying a space (1.10)

| ID | Question | Recommendation | Reason |
|---|---|---|---|
| D21 | Who may copy? | **Anyone with `space.export` on the source, which also works in an archived space. They pick the target SBU and a new space name. An admin of the target SBU accepts or declines. If the asker is one, it is accepted at once.** | Copying takes content out, as exporting does (10.2). It also lets an archived space's content live on. |
| D22 | What is copied? | **The pages the asker can view when it is accepted, rechecked then. Each published page becomes version 1 of its copy, published by the asker, with the change note "Copied from another space". A page never published is copied as an unpublished draft. Files used, labels, restrictions (C5) and space templates are copied. No history, comments, watches or favorites. Tree order is kept.** | 1.10. Readers of the new space see content at once. Restrictions keep hidden what was hidden. |
| D23 | Its permissions? | **A new space in the target SBU with the defaults of 10.3. Its admins change them after.** | 1.8. |
| D24 | Size and transaction? | **Up to 2,000 pages, in one transaction, with an idempotency key. A larger space is refused with the count.** | `README.md` 7.3. |

### General

| ID | Question | Recommendation | Reason |
|---|---|---|---|
| D25 | New permissions? | **`sbu.manage-spaces` (SBU admins: archive, reactivate, ask for and approve moves, accept copies) and `spaces.manage` (organization admins: list archived and requested spaces, delete, carry out moves). Neither gives any content access.** | Permissions, never role names. |
| D26 | Organization admins' access? | **Moving or deleting a space gives them nothing in it. They never see page titles.** | `README.md` 6. |
| D27 | Audit? | **`spaces.move-requested`, `-approved`, `-declined`, `-cancelled`, `spaces.moved` (with both SBU IDs), `spaces.copy-requested`, `-accepted`, `-declined`, `spaces.copied` (source space and page count), `spaces.deletion-started`, `spaces.deleted`, and the changed `pages.moved`. Never titles or names.** | `README.md` 7.9. |
| D28 | Speed? | **On the Phase 11 data set: moving a 500-page tree within 3 seconds, copying a 2,000-page space within 60 seconds, deleting a 10,000-page space within 30 minutes of worker time.** | Measured, so slow parts are known before Phase 18. |
| D29 | Packages? | **None.** | Nothing here needs one. |
| D30 | Screens? | **Space settings gain Archive, Reactivate, Move to another SBU and Copy space. The page's organize screen gains a target space for moving and copying. Space requests on the SBU admin screen. A new `/admin/spaces` for organization admins. Plain styling until Phase 16.** | The Phase 16 look-and-feel decision. |

## Tables

| Table | Change |
|---|---|
| `spaces` | Status adds `deleting`, with `deletion_requested_by_user_id` and `deletion_requested_at`, set together. Adds `archived_at` and `archived_by_user_id` |
| `space_requests` | New: organization, kind (`move` or `copy`), space, from and to SBU, proposed name, status (`waiting-target`, `waiting-organization`, `done`, `declined`, `cancelled`), who asked, approved, declined or carried it out, and when. At most one open move request per space |

One generated migration, `0019_space-moves-copies.sql`. Custom SQL only if Drizzle can't express a check. `spaceAccess` must give nothing for `deleting`, which is a permissions module change with its own tests.

## Commands and queries

New: archive and reactivate a space, delete a space, purge deleting spaces (worker), ask for, approve, decline, cancel and carry out a space move, ask for, accept and decline a space copy, list space requests (SBU admins and organization admins), list archived spaces (organization admins), list target spaces for moving and copying a page. Changed: move page and copy page (another space), `spaceAccess` (`deleting`), purge (shared by space deletion), the page organize, space settings and admin screens.

## Security rules

- Every new list (target spaces, space requests, archived spaces) filters through the permissions module, and joins the permission matrix.
- A moved page is never visible to anyone who couldn't see it before, except through the target space's grants, which the mover chose by picking the space (2.4).
- Copies never include a page the copier can't view at the time of copying.
- Organization admins see names and counts only, never titles or content (C2).
- A deleting space grants nothing from the moment it is marked.
- Space names and page titles are never in audit, outbox payloads or logs.

## Out of scope

Deleting SBUs (C3), email or notices for space requests (D20), moving personal spaces (1.11), moving trashed pages, copying history or comments, export and import (15), the visual design (16), the audit viewer and retention (17).

## Tests

- **Unit:** request status changes, which grants change on a space move, title clash lists, the move permission rule, copy planning order and limits.
- **Integration:** page moves for each kind of actor, with hidden or uneditable children, archived spaces, restricted ancestors left behind, title clashes, old slugs redirecting, trashed children, the owner rule and rollback; page copies between spaces; archive and reactivate; space moves through every step and refusal, grants after; space copies with hidden pages left out, rechecked on acceptance, versions, files, labels and templates; deletion hiding the space at once and purging everything, including after a restart midway; live editors disconnected after a move.
- **Permission matrix:** every new operation and read path, for every kind of actor, including an organization admin without content access and an admin excluded by a restriction.
- **Browser:** move a page tree to a space in another SBU and see it there with its restrictions; copy a page to another space; archive and reactivate a space; ask for, approve and carry out a space move; copy a space and accept it; delete an archived space.

## Validation checklist

- [ ] `npm ci`, lint, typecheck, build, `npm audit --omit=dev`
- [ ] Unit and integration tests, in PowerShell
- [ ] Browser tests, with `next dev` and against the production build
- [ ] `db:generate` reports no changes. The migration is reviewed and applied over Phase 13 data
- [ ] Every operation is in the permission matrix and every page states its access
- [ ] Important rules broken on purpose are caught by tests
- [ ] Measured: D28
- [ ] No page content, titles or space names in audit, outbox or logs, and no secret in the repository
- [ ] CI passes after a push, otherwise reported as not run

## Required Phase Completion Report

`docs/Phase-14-Completion-Report.md`, with the same sections as before.
