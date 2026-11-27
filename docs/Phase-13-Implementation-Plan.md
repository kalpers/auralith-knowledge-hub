# Phase 13: Verification, Tasks, Home and Profiles Implementation Plan

**Status: approved by the owner, 2026-11-27. C1 to C4 and D1 to D23 as recommended.**

## Purpose

Pages can be marked Verified or Outdated, with a valid-to date that reminds the page owner and turns into "Needs review" once it passes (2.9, 2.14, 9.3). Tasks assigned to a person are collected under My tasks (3.4). Home shows recent items, favorites, watched updates, my drafts, my tasks and pages awaiting my review (12.1). Profiles show name, initials, photo, title, SBUs and recent work the viewer can see (12.2). Search gets the verified filter and ranking left over from Phase 11 (8.2, 8.3).

## Starting state, checked 2026-11-27

- Phase 12 is accepted and committed (`0e2388e`, CI passed). The working tree is clean on `main` at `f99c85f`.
- There is no verification yet. `pages.owner_user_id` exists and is set to the creator. It is used for access requests (10.7) and restriction-removal notices (10.6). Nothing changes it.
- Tasks exist in content since Phase 6: `taskItem` with `id`, `checked`, `assigneeId` and `due` (a date without a time). Ticking happens only in the editor and takes effect on publish (Phase 6 C4). Task notices exist (Phase 9).
- The home page (`src/app/page.tsx`) shows security notices and a list of links. `/favorites` and `/recent` exist (Phase 11, `search/personal-lists.ts`).
- Drafts record who changed them since the last publish (`page_drafts.editor_user_ids`).
- `users` holds name, email and status. There is no title, photo or profile page. SBU members can be listed only with `sbu.view-members`. Finding people is limited to editors of a page (Phase 6 C2).
- Search ranking is one function, `ranking` in `search/search.ts`, left for Phase 13 to change (Phase 11 C1).
- Notification kinds: mention, task, share, published, access_requested, restriction_removed, reply, comment, with a check constraint on the table.
- Timed work runs in the outbox worker (`infrastructure/outbox/worker.ts`): outbox every 5 seconds, cleanup every hour.
- The last migration is `0017_templates.sql`. `search:reindex` rebuilds search from stored content.

## Conflicts needing a decision

| ID | Conflict | Recommendation | Reason |
|---|---|---|---|
| C1 | 2.14 says verifying "sets a verifier, a page owner and a valid-to date". A page already has an owner (the creator), who gets access requests and restriction notices. It isn't clear if the verification owner is the same person. | **One owner. Verifying can change `pages.owner_user_id` to any active person who can edit the page, the verifier by default. The change is audited, and access requests and notices then go to the new owner.** | Two owners would confuse who looks after a page. The existing field means the same thing. |
| C2 | `README.md` 4 says readers see published versions. Verification state changes without publishing (2.14: publishing doesn't extend the date). | **Verification is page information, not content, like the title's slug or restrictions. It lives on the page, not in versions. Readers see its current state. Each change is audited.** | Versions stay append-only and unchanged. 2.14 needs state that survives publishes. |
| C3 | 3.4 collects tasks under My tasks, but tasks can be ticked only in the editor (Phase 6 C4). An assignee with only view or comment permission can never tick their own task. | **Keep Phase 6 C4. My tasks lists tasks from the current published version and links to the page, and to the editor for people who can edit. No ticking outside the editor.** | Ticking elsewhere needs state outside versions, which readers would then see instead of the published version. It can be a later feature. |
| C4 | 12.2 shows a person's SBUs on their profile, but SBU members can only be listed with `sbu.view-members`. | **A profile lists only the SBUs whose members the viewer may see (`sbu.view-members`).** | A profile must not reveal more than the SBU screens already do. |

## Decisions for the owner

### Verification (2.9, 2.14)

| ID | Question | Recommendation | Reason |
|---|---|---|---|
| D1 | How is it stored? | **Columns on `pages`: `verification_status` (`verified`, `outdated` or null), `verified_by_user_id`, `verification_changed_at`, `valid_until` (a date, only when verified) and `reminded_for` (the valid-to date already reminded). "Needs review" is worked out: verified and `valid_until` before today.** | One row per page, read with the page. No stored "needs review" that could fall out of date. |
| D2 | Who can verify, mark Outdated or clear the tag? | **Anyone with `page.edit` on the page, in a space that isn't archived. No new permission.** | 2.14: "someone with edit permission". An archived space is read only. |
| D3 | What does verifying ask for? | **A valid-to date, 6 months ahead by default, from tomorrow to 3 years ahead, and the page owner (C1). Verifying again replaces the date. Marking Outdated takes an optional reason shown on the page, up to 300 characters, never audited.** | 2.14. The reason helps readers find the newer page. |
| D4 | Which day does a date end? | **Dates are calendar dates in UTC. A page needs review from the day after its valid-to date.** | There is no organization time zone. Phase 16 or 17 can add one. |
| D5 | Where does it show? | **A tag by the page title (Verified, Needs review or Outdated) with who and when, on the page, in search results, child-page and label macros, and the page's history screen. Changes appear in the page's audit history only.** | 2.9. Shown wherever a reader chooses between pages. |
| D6 | Reminders (2.14, 9.3)? | **The worker checks every hour. A page whose date is 14 days away or less, and not yet reminded for that date, gets one `verification_due` notice to its owner, through the outbox, checked again at delivery. If the owner can no longer edit it or isn't active, nobody is reminded, and the page still shows Needs review. Trashed pages and archived spaces get none. Emailed by default.** | Notices go through the outbox (`README.md` 7.4). Nobody is told about a page they can't edit. |
| D7 | Copies, trash, restore, versions? | **A copy starts unverified, owned by the copier. Trash and restore keep the state. Publishing, restoring a version and removing a version don't change it.** Moves are Phase 14 and keep it. | 2.14: publishing doesn't extend the date. |

### Tasks (3.4)

| ID | Question | Recommendation | Reason |
|---|---|---|---|
| D8 | How are tasks found? | **A `page_tasks` table rebuilt from the current published version in the publish transaction, and on restore. Holds page, task ID, assignee, due date, checked, and the task's text cut to 300 characters. Removed when a page is purged. `search:reindex` also rebuilds it, and the upgrade note in `README.md` 11 says so.** | Reading 10,000 versions' JSON on every request would be slow. The same approach as search rows. |
| D9 | What does My tasks show? | **`/tasks`: open tasks assigned to me on pages I can view now, soonest due first, then those without a date. Overdue ones are marked. A second tab lists done tasks from the last 90 days. Up to 200.** Trashed pages and pages I can't view are left out. | 3.4. The same access filter as every list. |
| D10 | Tasks inside included pages or templates? | **Only the page that holds a task lists it. Included pages (macros) and templates add nothing.** | A task has one home. |

### Home (12.1)

| ID | Question | Recommendation | Reason |
|---|---|---|---|
| D11 | Which sections? | **Six, each up to 10 items with a "See all" link: My tasks (D9), Awaiting my review (pages I own that need review or are due within 14 days, which I can still edit), My drafts (drafts I changed since the last publish, on pages I can still edit), Watched updates (pages published in the last 30 days among pages and spaces I watch, not by me), Recent (Phase 11) and Favorites (Phase 11).** Security notices and links stay. | 12.1. |
| D12 | Access? | **Every section filters through `pageFilter` and joins the permission matrix. Hidden pages are simply absent, with no count.** | `README.md` 6. |
| D13 | Speed? | **On the Phase 11 data set (10,000 pages), home opens within 500 ms for a typical person.** | The same goal as search and macros. |

### Profiles (12.2)

| ID | Question | Recommendation | Reason |
|---|---|---|---|
| D14 | Who can see a profile? | **Every signed-in person, at `/people/<id>`, reached from names on pages, history, comments and admin screens. No people directory or people search.** Email is never shown. | 12.2 without widening Phase 6 C2. |
| D15 | What does it show? | **Name, initials, photo, title, status (Deactivated if so), the SBUs the viewer may see (C4), and the last 20 pages the person published or contributed to that the viewer can view. An anonymized person shows "Former user" only.** | 12.2. 13.6. |
| D16 | Who edits it? | **The person edits their own title (up to 100 characters) and photo on My account, as they do their name. Organization admins with `users.manage` can remove a title or photo, audited. Anonymizing removes both.** | People own their profile. Admins can remove something unsuitable. |
| D17 | Photos? | **PNG, JPEG or WebP, up to 2 MB, recognized by their bytes (`files/detect-kind.ts`), not SVG. Stored through `FileStorageService` under a separate key, never in `public/`. Served only to signed-in people with `nosniff`, the detected type and a private cache. A replaced or removed photo is deleted through the outbox. No resizing.** | `README.md` 7.7. Resizing would need an image package, which isn't worth it for 100 people. |

### Search (8.2, 8.3)

| ID | Question | Recommendation | Reason |
|---|---|---|---|
| D18 | Verified filter? | **Verified, Needs review, Outdated or Not verified, for page results. Comments and files follow their page's state.** | 8.2, left from Phase 11 C1. |
| D19 | Ranking? | **Title matches still come first. Within each group, relevance is multiplied by 1.5 for Verified and 0.5 for Outdated. Needs review gets no change.** | 8.3: verified rise and outdated sink without beating a better match. |

### General

| ID | Question | Recommendation | Reason |
|---|---|---|---|
| D20 | New permissions? | **None. `page.edit` for verification, `users.manage` for removing a photo or title, `sbu.view-members` for SBUs on a profile.** | Existing permissions already say who may do each. |
| D21 | Audit? | **Verify, mark Outdated, clear, change of owner, photo and title changes (not their content), and admin removals. The Outdated reason and task text are never audited.** | `README.md` 7.9. |
| D22 | Packages? | **None.** | Nothing here needs one. |
| D23 | Screens? | **The new home, `/tasks`, `/people/<id>`, a Verify dialog and tag on the page, a title and photo section on My account, and the verified filter in search. Plain styling until Phase 16.** | The Phase 16 look-and-feel decision. |

## Tables

| Table | Change |
|---|---|
| `pages` | Adds `verification_status`, `verified_by_user_id`, `verification_changed_at`, `valid_until`, `outdated_reason`, `reminded_for`, with checks that the date is set only when verified and the reason only when outdated |
| `page_tasks` | New: organization, page, task ID, assignee, due date, checked, text. Unique task ID per page. Indexes on assignee and page |
| `users` | Adds `title`, `photo_key`, `photo_kind`, `photo_changed_at` |
| `notifications` | Kind check adds `verification_due` |

One generated migration, `0018_verification-tasks-profiles.sql`. Custom SQL only if Drizzle can't express a check. None of these tables decides access.

## Commands and queries

New: verify, mark Outdated, clear verification, send verification reminders, list my tasks, the six home sections, get a profile, set or remove my title and photo, remove someone's title or photo (admin), download a photo. Changed: publish and restore (rebuild tasks), purge (remove tasks), copy page (starts unverified), search filter and ranking, the page, history and macro screens (tag), anonymize (removes photo and title), `search:reindex` (also tasks).

## Security rules

- Every new list (My tasks, each home section, profile recent work, search filter, macro tags) filters through `pageFilter` and joins the permission matrix.
- Verification changes check `page.edit` through the permissions module. A hidden page gives "Not found or no access".
- Reminders are rechecked at delivery and never sent about a page the owner can't edit.
- Photos are authorized downloads with a detected image type. No SVG.
- Organization admins get no content access from any of this.
- Task text, Outdated reasons and photos are never in audit, outbox payloads or logs.

## Out of scope

Ticking tasks outside the editor (C3), page view counts (12.3, Later), a people directory, organization time zones, image resizing, moves keeping verification across spaces (14), export of tags (15), and the visual design (16).

## Tests

- **Unit:** needs-review dates (UTC, edges), valid-to limits, reminder selection, task extraction from content (nested, repeated IDs, no assignee), ranking weights, photo type detection, profile fields.
- **Integration:** verify, outdated and clear for each kind of actor and in an archived space; owner change and its effect on access requests; reminders once per date, none for trashed, archived, inactive or excluded owners; tasks rebuilt on publish and restore, hidden by restriction and trash, removed on purge, rebuilt by reindex; each home section; profiles with and without `sbu.view-members`; anonymized profiles; photo upload, replace, remove and download; audit without content.
- **Permission matrix:** every new operation and read path, for every kind of actor, including an organization admin without content access and an admin excluded by a restriction.
- **Browser:** verify a page and see the tag in search; a page past its date shows Needs review; a reminder appears; an assigned task shows on home and My tasks and leaves when the page is restricted; set a title and photo and see them on the profile.

## Validation checklist

- [ ] `npm ci`, lint, typecheck, build, `npm audit --omit=dev`
- [ ] Unit and integration tests, in PowerShell
- [ ] Browser tests, with `next dev` and against the production build
- [ ] `db:generate` reports no changes. The migration is reviewed and applied over Phase 12 data
- [ ] Every operation is in the permission matrix and every page states its access
- [ ] Important rules broken on purpose are caught by tests
- [ ] Measured: home on the Phase 11 data set (D13)
- [ ] No page content, task text or photo in audit, outbox or logs, and no secret in the repository
- [ ] CI passes after a push, otherwise reported as not run

## Required Phase Completion Report

`docs/Phase-13-Completion-Report.md`, with the same sections as before.
