# Phase 9: Notifications, Sharing and Watching Implementation Plan

**Status: approved by the owner, 2026-11-25. C1 to C6 and D1 to D30 as recommended.**

## Purpose

People share pages, watch pages and spaces, and are told in the app and by email about what concerns them (9.1 to 9.5).

## Starting state, checked 2026-11-25

- Phase 8 is accepted, and CI passed on `a71f32f`, as reported by the owner. The only change in the working tree is the Phase 8 report's status.
- `account_notices` holds five security notices, and two that belong here: access requests and removed restrictions. Neither of those two is emailed or names a page. They show on the start page.
- The outbox worker runs in the web process every 5 seconds and delivers one event at a time. Nothing is written to it on publish (Phase 4 C6).
- Versions hold mentions and tasks by user ID. Tasks have IDs; mentions don't.
- Access requests are made only by the person who lacks access.
- There is no shared header. Each screen uses a plain `Page` component.

## Conflicts needing a decision

| ID | Conflict | Recommendation | Reason |
|---|---|---|---|
| C1 | 9.1 says sharing sends a link, but 9.4 rechecks access before sending, and `README.md` 6 filters notifications by what the reader can view. | **People who can't view the page are sent nothing. The sharer is told their names, and can copy the link, ask an admin, or share again later.** | A notice with a hidden page's title would reveal it. |
| C2 | Telling the sharer who lacks access (9.1) shows a reader who a restriction excludes. For a group it would also show its members, which readers can't see today. | **Name individual people, as 9.1 says. For a group, say only whether some members can't open the page, with no names or numbers.** A group of one still reveals that person. | Follows 9.1 and reveals as little as it can. |
| C3 | 9.1 lets the sharer ask an admin, but a request (10.7) belongs to the person who lacks access. | **Add `asked_by_user_id` to requests. It goes to the same people, shown as "Asked by A for B", and is audited. It counts toward the asker's limit of 20.** Only for individual people. | Reuses Phase 4, including its owner rule (C5). |
| C4 | 9.3 doesn't list removed restrictions, but 10.6 requires that notice. | **Add it as a kind.** | 10.6 is approved. |
| C5 | Notices filter by what the reader can view, but space admins are asked about pages they can't view (10.7). | **Access request notices need space administration, or owning and viewing the page. They name the space and the person. They name the page only to those who can view it.** | Same as the requests screen. |
| C6 | 9.3 lists replies and verification reminders. Comments are Phase 10 and verification Phase 13. | **Leave both kinds to those phases.** | No placeholders. |

## Decisions for the owner

| ID | Question | Recommendation | Reason |
|---|---|---|---|
| D1 | Which notices move? | **New access requests and removed restrictions become notifications. The five security notices stay separate, always emailed. Existing notices stay until dismissed.** | Security notices must not be switched off or lost in a list. |
| D2 | How is a publish turned into notices? | **The publish transaction writes one outbox event: page ID and version number. After commit, the worker finds recipients, checks each one's access and writes their notices in one transaction.** Usually within 5 seconds. | `README.md` 7.4. Publishing stays fast. |
| D3 | When is access checked? | **When the notice is made, when it is listed or counted, and before email.** Notices for hidden or trashed pages disappear, and return if access does. | 9.4. |
| D4 | Who is told of a mention? | **People mentioned more times than in the version before.** Never in drafts. | 9.3. Moving text tells nobody twice. |
| D5 | Task assignments? | **Open tasks whose assignee is new or changed, matched by task ID.** | 9.3. |
| D6 | Several reasons at once? | **One notice per person per publish: task, then mention, then published change.** Nobody is told of their own actions. | Less noise. |
| D7 | Restored versions (5.3)? | **Watchers are told. Mentions and tasks aren't announced.** | They were announced before. |
| D8 | What counts as a published change? | **Publishing and restoring, including a first publish in a watched space. Not moves, trash or restriction changes.** | 9.3. |
| D9 | Grouping (9.5)? | **One unread notice per person, page and publisher. Later publishes update it.** A new one starts once it is read. | 9.5. |
| D10 | Grouping email? | **An email about published changes waits 15 minutes and covers publishes in that time. Other emails go at once.** None is sent if the notice was read first. | 9.5. |
| D11 | Who can watch? | **Anyone who can view the page or space, for themselves only. Nobody sees who watches.** Losing access sends nothing but keeps the watch. | 4.3 takes the same approach to readers. |
| D12 | What does watching cover? | **A page: that page only. A space: every page in it the person can view.** | 9.2. |
| D13 | Automatic watching? | **On creating a page, and for a version's contributors when it is published. A copy watches only its top page. One account setting turns it off for the future.** | 9.2. |
| D14 | Unwatching? | **Remembered, so later edits don't watch it again. It also mutes that page in a watched space.** Mentions, tasks and shares still arrive. | Otherwise it couldn't be turned off in practice. |
| D15 | Existing pages? | **The migration makes active owners and version contributors watch their pages.** | Otherwise most current pages tell nobody. |
| D16 | Who can share, and what? | **Anyone who can view a page, with up to 20 people or groups at a time and an optional note of up to 500 characters. Spaces are shared through grants, as now.** | 9.1. Sharing gives no access. |
| D17 | Who can be chosen? | **Active people, found by name, 10 at a time, without email addresses. Organization groups, and groups of SBUs the sharer belongs to.** | Phase 3 C5 already lets everyone find active people. |
| D18 | Personal space owners? | **Their result links to the space's access settings, and to the page's restrictions where it has any.** They choose the access there. | 9.1. No second way to grant access. |
| D19 | Never-published pages, archived spaces? | **Both can be shared and watched by people who can view them.** | Neither changes content. |
| D20 | Are shares audited? | **No. Requests made for others are.** | Sharing changes no access. |
| D21 | Where do notices show? | **A "Notifications" link with an unread count on every signed-in screen, and a list, newest first, 50 at a time.** It updates when a screen loads. | 9.4. No new connection. Phase 16 does the design. |
| D22 | How are they marked read? | **Opening one from the list, "Mark read", or "Mark all read". Always by POST.** Opening the page another way doesn't. | Page loads and prefetching must not change data. |
| D23 | Email choices (9.4)? | **On or off for each kind. All on at first, except published changes.** | Automatic watching could otherwise send a lot. |
| D24 | What is in an email? | **Plain text: who, what, page title, link, share note and a link to the choices. Never content or change notes.** Title and access are read at sending. | Email can't be taken back. |
| D25 | Unsubscribe links? | **No one-click link. Choices need sign-in.** | `README.md` 1. |
| D26 | Email off, or late? | **Nothing is queued while email is off. A notification email more than 24 hours late is dropped.** | Turning email on must not send old mail. |
| D27 | Worker? | **Three separate loops: notices and file removal, account email, notification email.** | A slow mail server must not delay notices or password resets. |
| D28 | Repeats and order? | **Unique keys and version numbers make a repeated or late event harmless in the app. Sharing takes an idempotency key. An email can repeat if the server stops while sending.** | Delivery is at least once. |
| D29 | Kept how long? | **90 days, then deleted hourly. Purging a page deletes its notices and watches. Anonymizing deletes the person's notices, watches, choices and share notes.** | 13.6. Not a permanent record. |
| D30 | Packages? | **None.** | Nothing needed. |

## Tables

| Table | Change |
|---|---|
| `notifications` | New: recipient, kind (`mention`, `task`, `share`, `published`, `access_requested`, `restriction_removed`), page, actor, access request, first and last version number, share note, source event, read time, created and updated times |
| `watches` | New: user, a page or a space, watching or muted. Unique by user and target |
| `notification_preferences` | New: user, automatic watching, email on or off per kind |
| `access_requests` | Adds `asked_by_user_id`, empty unless asked for another |

A generated migration, and a custom one for D15. None of these tables decides access. `account_notices` keeps its kinds for existing rows.

## Commands and queries

New: list and count notifications, open, mark read, mark all read, watch, unwatch and mute, list my watches, get and set preferences, find people and groups to share with, share page, ask for another's access. Changed: create, copy, publish, restore, purge, request access, remove restriction, anonymize, page and space screens.

## Screens

Notifications, share, watch controls on page and space, watched items and email choices under My account, and requests showing who asked. Plain styling until Phase 16.

## Security rules

- Page operations go through `requirePagePermission`, space ones through `requireSpacePermission`. A person reaches only their own notices, watches and choices; another's answers as missing.
- Counts use the same filter as the list.
- Titles, notes and email addresses are never in the outbox, audit, logs or idempotency results. The outbox holds IDs and version numbers.
- Email text is plain. Line breaks are removed from names and titles in subjects. Links use `APP_BASE_URL`.

## Out of scope

Replies (10), verification reminders and the home feed (13), digests and chat (Later), live updates of the count, telling a requester the result, design (16), rate limits and retention settings (17).

## Tests

- **Unit:** new mentions and tasks between versions, including moved, repeated, ticked and nested; one notice per person; every email's text; hostile names, titles and notes.
- **Integration:** every command's success, refusal and rollback; each kind for each recipient; grouping, muting and automatic watching; access lost before the notice, before listing and before email; repeated, late and simultaneous events; removed versions and purged pages; email off, failing, delayed, read first and switched off; sharing with people and groups with and without access; requests for others; anonymizing; the backfill.
- **Permission matrix:** every new operation for every kind of actor, including counts, and an admin excluded by a restriction.
- **Browser:** mention, task, watch, grouped publishes, unwatch, share with and without access, ask an admin, read and mark read, email choices, and a restricted page leaving the list and count.

## Validation checklist

- [ ] `npm ci`, lint, typecheck, build, `npm audit --omit=dev`
- [ ] Unit and integration tests, in PowerShell
- [ ] Browser tests, with `next dev` and against the production build
- [ ] `db:generate` reports no changes; migrations reviewed and applied over Phase 8 data
- [ ] Every operation is in the permission matrix and every page states its access
- [ ] Important rules broken on purpose are caught by tests
- [ ] Measured: the unread count on 20,000 pages, and one publish with 100 watchers
- [ ] No title, note, address or content in audit, outbox or logs, and no secret in the repository
- [ ] CI passes after a push, otherwise reported as not run

## Required Phase Completion Report

`docs/Phase-9-Completion-Report.md`, with the same sections as before.
