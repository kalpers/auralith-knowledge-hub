# Phase 10: Comments Implementation Plan

**Status: approved by the owner, 2026-11-25. C1 to C5 and D1 to D24 as recommended.**

## Purpose

People comment at the bottom of a page and on selected text, reply, resolve inline threads and react with emoji (6.1 to 6.7). Replies and comments reach the notifications built in Phase 9.

## Starting state, checked 2026-11-25

- Phase 9 is accepted, and CI passed on `71fd715`, as reported by the owner. The working tree is clean at `04b84ca`.
- The permission engine already has `space.comment` and `page.comment`. Comment is separate from edit (6.2): `space.edit` doesn't include it. An edit restriction doesn't remove comment. A never-published page gives comment only to people who can edit it. Archived spaces give no comment.
- No comment tables, screens or commands exist.
- Content is schema version 3. Older versions have frozen parsers (`content-v1.ts`, `content-v2.ts`). An editor with another schema version is refused a live connection.
- The draft is edited at `/edit` in the live editor. Readers see the published version, drawn on the server by `page-content.tsx`.
- Only the collaboration process writes the Yjs draft (Phase 5 D1). The web process can't reach it, apart from the permission notices sent through `LISTEN/NOTIFY`.
- Notifications have six kinds. Replies were left to this phase (Phase 9 C6). Email never holds content (Phase 9 D24).
- `emojibase-data` is already a runtime dependency, used by the editor's emoji picker.

## Conflicts needing a decision

| ID | Conflict | Recommendation | Reason |
|---|---|---|---|
| C1 | An inline comment must follow its text through edits (6.4), but readers comment on the published version (6.2), which they can't change, and only the collaboration process writes the draft. | **A comment mark in the editor schema (version 4) holds the thread ID. Someone editing adds it directly. A reader's comment is anchored to the version they saw, by position and quoted text, and shown there. The next browser to open the editor finds that text in the draft and adds the mark, before any publish. If the text has changed by then, the thread becomes detached once a newer version is published.** Alternative: no mark. Every thread keeps only its quoted text, found again each time a page is shown. That is simpler, with no schema change, but fixing a typo inside the commented text detaches the thread. | Marks move with the text when others edit, as people expect. No new path into the collaboration process is needed. A browser that adds a mark could already write anything to the draft. |
| C2 | 6.7 makes a draft's inline comment visible to readers once published, but its quote was taken from the draft, and readers never see the draft (`README.md` 4). | **Readers see only text taken from a published version. Each publish records each thread's text under its mark. A thread started on the draft is shown to readers only once a version contains its mark.** Editors see the quote from the draft. | A quote of text that was never published would show the draft. |
| C3 | 6.5 lets space admins delete any comment, but under 10.6 they can't open a restricted page. | **Deleting another person's comment needs both administering the space and viewing the page.** The same rule as removing a version (Phase 8 C2). | They can't judge what they can't see. |
| C4 | The canonical scenario says "a reader comments; the editor is notified", but 9.3 lists only replies and mentions for comments. | **Add a `comment` kind: new comments and replies on a watched page tell its watchers. Email off at first, as for published changes.** Replies tell the thread's earlier writers as kind `reply`, emailed at first. | The editor watches the page from publishing it (Phase 9 D13). Without this, nobody hears of a comment that has no mention. |
| C5 | 5.5 removes a sensitive version, but a thread's reader quote (C2) may come from it. | **Removing a version takes each affected quote again from the newest remaining version holding the mark. If none does, the quote is cleared, and a thread started on the draft goes back to editors only.** | Otherwise removal leaves the text on screen. |

## Decisions for the owner

| ID | Question | Recommendation | Reason |
|---|---|---|---|
| D1 | What can a comment contain? | **Paragraphs, line breaks, bold, italic, strikethrough, inline code, links, page links, mentions, emoji, bulleted and numbered lists, and code blocks. Up to 10,000 characters. No images, files, tables or embeds.** Validated on the server by its own parser, `comment-content.ts`, versioned like page content. | Enough for discussion, and a much smaller checker. |
| D2 | How are threads shaped? | **A first comment and a flat list of replies, oldest first.** Replying to a reply adds to the same thread. | 6.1. Simple to read on a phone (3.11). |
| D3 | Who reads them? | **Page comments: anyone who can view the page. Inline threads: on the draft, people who can edit (6.7); after a version holds the mark, anyone who can view.** | 6.7. |
| D4 | Who writes? | **`page.comment` for comments, replies and reactions.** Someone who can edit but not comment can't start an inline thread. | 6.2. Edit and comment are separate permissions. |
| D5 | Where do inline comments start? | **Readers select text on the published page. People editing select text in the editor; that thread is on the draft.** Both open a box beside the text, or below it on a narrow screen. | 6.1, 6.7. Selection works on phones (3.11). |
| D6 | Detached threads (6.4)? | **Readers: detached when the current version lacks the mark. Editors: when the draft lacks it. Listed under "Detached" with the quote. They can still be replied to, resolved and reopened.** Removing the mark in the editor also detaches. | 6.4. |
| D7 | Resolving (6.3)? | **Inline threads only. Anyone who can comment can resolve and reopen. A resolved thread loses its highlight and is listed under "Resolved". Replying reopens it.** Not audited. | 6.3. Page comments don't need it. |
| D8 | Editing and deleting (6.5)? | **Authors edit and delete their own. "Edited" shows with the time; earlier text isn't kept. Deleting removes the text. A deleted comment with replies shows "Comment deleted"; one without disappears. Admin deletions (C3) are audited, without the text.** Optimistic concurrency on editing. | 6.5. Comments aren't versions, so earlier text needn't be kept. |
| D9 | Reactions (6.6)? | **On pages and comments, by anyone who can comment. Any single emoji from the picker's list, checked on the server. Each person adds or removes their own, up to 20 different ones per item. Readers see counts, and names on hover.** No notifications. | 6.6. Reacting is a small form of commenting. |
| D10 | Which version do page reactions belong to? | **The page, not a version.** | A reaction shouldn't vanish on each publish. |
| D11 | Notifications? | **`reply` to the thread's earlier writers. `mention` for people mentioned in a new or edited comment, once per person per comment. `comment` to watchers (C4). One notice per person per comment, in that order. Nobody is told of their own comment.** Each is checked against who can read the comment, when made, listed and emailed. | 9.3, C4. Same rules as Phase 9 D3 and D6. |
| D12 | What do they say? | **In the app: who, what kind, the page title and the first 200 characters of the comment as plain text, read when shown. Email: who, what kind, the page title and a link. Never the comment.** Deleted comments and hidden threads drop out. | Phase 9 D24. Email can't be taken back. |
| D13 | Grouping? | **None. Each comment is its own notice.** | 9.5 covers repeated publishes only. Comments are fewer. |
| D14 | Commenting automatically watches? | **Yes, with the same account setting as Phase 9 D13.** An earlier unwatch is respected. | 9.2 says editing does. Commenters want replies. |
| D15 | Live updates? | **None. Comments load with the page, and after your own actions. A "Show new comments" link appears when the page is reloaded.** | No new connection, as Phase 9 D21. |
| D16 | Trash, purge, copy and move? | **Trashed with the page and restored with it. Purging deletes them and their notices and reactions. Copies get no comments, and their comment marks are removed. Moves within a space keep them.** Moves between spaces are Phase 14. | 2.5, 2.7, 2.13. |
| D17 | Restoring a version (5.3)? | **Marks in the old content reattach their threads, if those still exist and are not deleted.** | Restore publishes the old content as new. |
| D18 | Archived spaces? | **Comments and reactions stay readable. Nothing can be added, edited, resolved or deleted, except by an admin under C3.** | `README.md` 6. Archived spaces are read only, and sensitive text can still be removed. |
| D19 | Anonymizing (13.6)? | **Comments stay, under the anonymized name. Mentions show the new name.** | 13.6 keeps names on work. |
| D20 | Limits? | **2,000 threads per page and 500 comments per thread.** Rate limits wait for Phase 17. | Keeps a page loadable. |
| D21 | Repeats? | **Adding a comment or reply takes an idempotency key.** | A double click must not post twice. |
| D22 | Schema version 4? | **Freeze version 3 as `content-v3.ts`. Version 4 adds only the comment mark. Open editors on version 3 are asked to reload.** | The pattern of earlier phases. Every version stays readable. |
| D23 | Where are comments shown? | **Below the page content, with a count at the top that links to them. Inline threads in a side panel on wide screens, and below the text on narrow ones. In the editor, the same panel for draft threads.** Plain styling until Phase 16. | 6.1. |
| D24 | Packages? | **None.** | Tiptap core makes marks. The emoji list is already here. |

## Tables

| Table | Change |
|---|---|
| `comment_threads` | New: page, kind (`page`, `inline`), started on (`draft`, `version`), version number and text range for threads started on a version, draft quote, published quote, version that last held the mark, resolved by and at, created and updated times |
| `comments` | New: thread, author, body, schema version, edited at, deleted at and by, `version`, created time |
| `reactions` | New: a page or a comment, person, emoji, created time. Unique by target, person and emoji |
| `notifications` | Adds `comment_id`, and the kinds `reply` and `comment` |
| `notification_preferences` | Adds email choices for `reply` (on) and `comment` (off) |

One generated migration. No custom SQL is needed. None of these tables decides access.

## Commands and queries

New: list a page's threads, add a page comment, start an inline thread on the draft or a version, reply, edit, delete, resolve, reopen, add and remove a reaction, list pending anchors for the editor, record an anchor added. Changed: publish and restore (record each thread's published quote), copy (removes marks), purge, remove a version (C5), page and editor screens, notifications.

## Screens

Comments below the page, inline threads beside or under the text, a comment box with the small editor, reactions on the page and on each comment, and draft threads in the editor's side panel. Plain styling until Phase 16.

## Security rules

- Every comment operation goes through `requirePagePermission`, then the thread's own rule (D3). A hidden thread, a hidden page and a missing one give the same answer.
- Lists, counts, notices and email all use one query for what a person can read, in `src/modules/comments/visible.ts`.
- A comment mark naming a thread of another page, or one that doesn't exist, is ignored.
- Comment bodies are validated on the server and rendered without HTML, as page content is.
- The outbox, audit, logs and idempotency results hold IDs only. Never comment text or quotes.

## Out of scope

Searching comments (Phase 11), comment export (Later), moves between spaces (14), the visual design (16), rate limits and retention (17), live updates of comments.

## Tests

- **Unit:** the comment parser with hostile input; schema version 4 and reading versions 1 to 3; finding a reader's anchor in a changed draft; the published quote; who is told and in what order.
- **Integration:** every command's success, refusal and rollback; D3 for every kind of reader, including draft threads; detaching, reattaching on restore, and C5; trash, purge and copy; archived spaces; admin deletion and its audit; reactions and their limits; notices for replies, mentions and watchers, with access lost before listing and before email; idempotency.
- **Permission matrix:** every new operation and read path for every kind of actor, including comment counts and an admin excluded by a restriction.
- **Browser:** page comment and reply with the editor notified; a reader's inline comment surviving another person's edits and a publish; a draft thread hidden from a reader until published; deleting the text and seeing it detached; resolve and reopen; edit and delete; reactions; commenting on a narrow screen.

## Validation checklist

- [ ] `npm ci`, lint, typecheck, build, `npm audit --omit=dev`
- [ ] Unit and integration tests, in PowerShell
- [ ] Browser tests, with `next dev` and against the production build
- [ ] `db:generate` reports no changes; the migration reviewed and applied over Phase 9 data
- [ ] Every operation is in the permission matrix and every page states its access
- [ ] Important rules broken on purpose are caught by tests
- [ ] Measured: a page with 500 threads and 5,000 comments, and the unread count with comment notices
- [ ] No comment text, quote or address in audit, outbox or logs, and no secret in the repository
- [ ] CI passes after a push, otherwise reported as not run

## Required Phase Completion Report

`docs/Phase-10-Completion-Report.md`, with the same sections as before.
