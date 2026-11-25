# Phase 8: Versions Implementation Plan

**Status: approved by the owner, 2026-11-25. C1 to C4 and D1 to D24 as recommended.**

## Purpose

People see a page's history, compare versions and restore one. Space admins remove a version that holds something sensitive (5.1 to 5.6).

## Starting state, checked 2026-11-25

- Phase 7 is accepted, and CI passed on `542cdef`, as reported by the owner. The working tree was clean and matched the last known state of GitHub.
- Each publish already stores a version with its publisher, contributors, note and time (5.1). Nothing shows them.
- Triggers refuse changes to `page_versions` and `file_versions`, except purging, and file versions becoming visible to readers.
- Discarding a draft keeps it for 30 days and starts a new generation. Restoring will reuse this.
- Nothing deletes versions by age (5.6), so that needs only a test.

## Conflicts needing a decision

| ID | Conflict | Recommendation | Reason |
|---|---|---|---|
| C1 | 5.5 asks for a reason and an audit entry, but `README.md` 7.9 and the audit rules allow no free text, which could repeat the secret. | **The reason is a required choice: personal data, password or key, confidential, legal, other. It is audited. An optional note, up to 500 characters, is kept with the removal, outside the audit log, and shown only to space admins who can view the page.** | Keeps both rules. The audit log can never be cleaned. |
| C2 | 5.5 lets space admins remove a version, but under 10.6 they can't open a restricted page. | **Removing needs both administering the space and viewing the page. An admin who can't view it must first remove the restriction or be added to it.** | They can't judge what they can't see. |
| C3 | A removed version's images and files would stay downloadable. Phase 7 removes file versions only with the whole file, and `README.md` 7.2 doesn't mention them. | **The remover chooses which file versions go with it, from those that no remaining version, the draft or a kept discarded draft uses. All are ticked at first, apart from any added through the file list. Extend the exception in `README.md` 7.2 and `CLAUDE.md`.** Alternative: purge the whole file by hand, which also loses its good versions. | Replacing a sensitive screenshot under the same name is a likely case. |
| C4 | The same text may be in neighboring versions, and in discarded drafts, which 4.8 keeps for 30 days. | **Up to 50 versions can be removed at once. A choice, off at first, also deletes the page's discarded drafts, as an exception to 4.8. The screen says that the current version, the draft, copied pages, downloads already made and backups are not changed.** | Otherwise removal would look complete when it isn't. |

## Decisions for the owner

| ID | Question | Recommendation | Reason |
|---|---|---|---|
| D1 | Addresses? | **`/history`, `/history/{number}` and `/history/compare?from=&to=` below the page.** Old slugs redirect as they do for pages. | Same as the page's other screens. |
| D2 | Who sees history? | **Anyone who can view the page: title, number, publisher, contributors, note and time, newest first, 50 at a time.** | 5.4. |
| D3 | What can an old version reveal? | **Links, people, embeds and files are resolved for the reader as they are today. Files use the Phase 7 rules.** | It must not reveal a page or file hidden since. |
| D4 | Missing and removed versions? | **A removed version stays in the list as "Removed", with its number, publisher, time, who removed it and when. Opening, comparing or restoring it answers as for a number that never existed.** Its title, content, note and contributors are deleted. | History shows that something was there. |
| D5 | How is removal stored? | **The version is deleted and a row added to `removed_page_versions`, in one transaction. Triggers allow only that, refuse the current version, and make removals append-only, apart from purging the page.** | Content is really gone, and code that reads versions never meets an empty one. |
| D6 | What is compared? | **Title and content, by block, then words inside changed text. Lists, tables, columns, panels and expands are compared inside. Code is compared by line. Media, embeds and diagrams show old and new.** | 5.2. |
| D7 | Formatting only? | **The same words with other formatting or settings are marked "Formatting changed".** | Marking them removed and added would hide real changes. |
| D8 | Moved blocks? | **Shown as removed and added.** | Detecting moves is unreliable. |
| D9 | How is it shown? | **One column, with `ins` and `del` and labels, not color alone. "Show changes only" hides unchanged blocks. Buttons go to the next and previous change.** | Works with screen readers and on phones. |
| D10 | Which is older? | **The lower number, whatever order is chosen. By default a version is compared with the one before it that remains.** | One answer for a pair. |
| D11 | Where is it worked out? | **On the server, outside any transaction, from two checked versions. Work is limited. What is too large to compare is shown whole, as removed and added, and says so.** | Two 1 MB pages must not stop the one web process. |
| D12 | Package? | **`diff` 9.0.0 (BSD-3-Clause, no dependencies) to compare sequences. Words are split with the built-in `Intl.Segmenter`. Matching blocks and drawing the result is our own code.** | Splits words in languages without spaces. Nothing produces HTML. |
| D13 | Who can restore? | **Anyone who can edit the page. Not the current version.** Archived spaces refuse, as they allow no editing. | 5.3 and 2.2. |
| D14 | What does restoring do? | **In one transaction, it publishes the old content as a new version, keeps the old draft as in 4.8, and starts a new draft generation with the restored content.** Other editors' screens become read only and offer to copy their text. | 5.3. Reuses Phase 5 D3, D14 and D18. |
| D15 | An unpublished draft? | **The collaboration process stores first. The warning names whose unpublished edits would leave the draft. If someone else has edited since, it is refused and the warning shown again. If the process can't be reached, restoring is refused.** | 5.3 and 4.8, as for discarding and publishing. |
| D16 | The title? | **The current title stays.** | Restoring a title would change the address and could clash. 5.3 says content. |
| D17 | Contributors and note? | **The restorer is publisher and contributor. A note is optional. The version records the number it came from, shown as "Restored from version 3".** | Old authors didn't write the new version. |
| D18 | Old content and today's rules? | **Content is read with its own version's checker and written as today's. Embeds no longer allowed become links. Lost files show as unavailable or deleted. The confirmation says so first.** | Refusing would make some versions impossible to restore. |
| D19 | Content that names a removed file version? | **It shows "This file was deleted", and publishing allows it. Numbers never issued are still refused, and numbers are never reused.** | A browser can still hold one. Today publishing would fail. |
| D20 | Removing every version of a file? | **The file is removed, as in a purge.** | A file without versions can't exist. |
| D21 | Removal in an archived space? | **Refused, as purging trash is. The space is reactivated first.** | `README.md` 6: archived spaces are read only. |
| D22 | Repeated requests? | **Restoring takes an idempotency key. Removing a version twice is not found.** | `README.md` 7.5 for publishing. |
| D23 | Audit? | **`pages.version-restored` (numbers), `pages.versions-removed` (numbers, reason, whether discarded drafts were deleted) and `files.version-removed` for each file version. IDs, numbers and codes only.** | 13.7. |
| D24 | Change notes? | **As now: optional, with the existing limit, and never changed later.** | Versions are append-only. |

## Tables

| Table | Change |
|---|---|
| `page_versions` | Adds `restored_from`, a version number, empty unless restored |
| `removed_page_versions` | New: page, number, publisher, published time, who removed it, when, reason, note. Unique by page and number |

A generated migration, and a custom one that replaces the two append-only functions and adds triggers for the new table. Existing versions and drafts are not changed.

## Commands and queries

New: list versions, get version, compare versions, preview restore, restore version, preview removal, remove versions. Changed: publish (D19), purge page, and the page screen (link to history).

## Screens

History list with a choice of two versions, an old version with a notice that it isn't current, comparison, restore confirmation, and removal for space admins. Plain styling until Phase 16.

## Security rules

- Every operation goes through `requirePagePermission`. Removal also needs `space.administer`, under the same locks.
- Hidden, missing and trashed pages, and missing and removed versions, give one answer.
- Draft content and unpublished edits never appear in history or a comparison.
- Comparisons are React elements built from checked content, with no HTML.
- Removed content and notes aren't in audit, the outbox, logs or idempotency results.
- Files are removed from storage through the outbox, after commit.

## Out of scope

Comparing the draft with a version, scheduled publishing, notices (9), comments (10), search (11), history moving between spaces (14), export (15), visual design (16), retention settings (17).

## Tests

- **Unit:** comparing every block, mark and attribute; schema versions 1 to 3 with each other; nothing and everything changed; lists, tables and merged cells; languages without spaces; limits; hostile content. The old side of every comparison must rebuild the older version, and the new side the newer.
- **Integration:** history, paging and 5.6; every command's success, refusal, audit and rollback; restoring with drafts, live editors, late edits, repeated requests, a stopped collaboration process, old schemas, disallowed embeds and lost files; simultaneous restore, publish and removal; triggers refuse every other change; removal with files shared by versions, drafts, discarded drafts and copies; bytes released; purging after removal; removed text in no row of the page, including the live document's stored state, when the draft doesn't hold it.
- **Permission matrix:** every new operation for every kind of actor, including an admin excluded by a restriction, and downloads of files in old and removed versions.
- **Access loss:** history stops being readable at once.
- **Browser:** publish twice with notes, read history, compare, restore with a warning while another person edits, recover the replaced draft, remove a version with its image, a reader's view of each, and keyboard use of the comparison.

## Validation checklist

- [ ] `npm ci`, lint, typecheck, build, `npm audit --omit=dev`, licenses
- [ ] Unit and integration tests, in PowerShell
- [ ] Browser tests, with `next dev` and against the production build
- [ ] `db:generate` reports no changes; migrations reviewed and applied over Phase 7 data
- [ ] Every operation is in the permission matrix and every page states its access
- [ ] Important rules broken on purpose are caught by tests
- [ ] Time to compare two 1 MB pages, similar and entirely different, measured
- [ ] No title, note or content in audit, outbox or logs, and no secret in the repository
- [ ] CI passes after a push, otherwise reported as not run

## Required Phase Completion Report

`docs/Phase-8-Completion-Report.md`, with the same sections as before.
