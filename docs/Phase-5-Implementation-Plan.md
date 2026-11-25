# Phase 5: Live Editing Implementation Plan

**Status: approved by the owner, 2026-11-25 (C1 to C3 and D1 to D29 as recommended).**

## Purpose

Several people edit one page at once and see each other, through the collaboration process (4.1 to 4.8). People who lose access are disconnected.

## Starting state, checked 2026-11-25

- Phase 4 is committed (`0f186b5`) and matches GitHub. Its report still says it awaits review, and its CI result isn't recorded. The GitHub command line isn't installed here, so CI could not be checked.
- The collaboration process serves only the Phase 0 test document. It has no sign-in, origin check or database use, and Hocuspocus prints caught errors itself, bypassing our logger.
- Drafts are JSON with a version check. The editor, title and toolbar are for one person.
- Browser tests start the collaboration process with the normal `DATABASE_URL`, not the test database. This phase must fix that.
- The register holds ADMIN-001 and TITLE-001. DEV-001 is undecided.

## Conflicts needing a decision

| ID | Conflict | Recommendation | Reason |
|---|---|---|---|
| C1 | 4.6 asks for tests with 12 editors and 100 users. The roadmap puts 4 here, but 4.6 in Phase 18. | **Test 12 editors on one page here. Do the 100-user load test in Phase 18.** | It finds design faults early, without building the load test twice. |
| C2 | 4.8 allows discarding the draft, but a page that was never published has nothing to go back to. | **Refuse discarding there. The page can be trashed instead.** | Trash already covers it. |
| C3 | 4.5 says "at once". The database tells the collaboration process at commit, so an edit in the few milliseconds before the message arrives can still be accepted. | **Accept, and record it as LIVE-001. From the moment the message arrives, edits wait until their author is rechecked.** Alternative: a database check for every edit, about 20 ms each. | The edit is one the person could have made a moment earlier. README 3 already chose this design. |

## Decisions for the owner

| ID | Question | Recommendation | Reason |
|---|---|---|---|
| D1 | Where is the draft kept? | **In `page_drafts`: the Yjs state, and beside it the content as JSON from the same state. Only the collaboration process writes the Yjs state.** | Publishing and copying need no Yjs, and two writers can't diverge. |
| D2 | Existing drafts? | **Converted when first opened, under a lock. New and copied pages also start as JSON.** | No conversion command, and nothing is converted twice. |
| D3 | Replacing a draft? | **Each draft has a generation number, part of the live document's name. Discarding or recovering starts a new generation and closes the old one.** | Otherwise a returning browser would merge the old text back in. |
| D4 | The title? | **Shared text in the same document, without cursors.** It still applies on publish. | Two people can change it safely. |
| D5 | When is the draft stored? | **One second after typing pauses, at least every 5 seconds, when the last editor leaves, and on shutdown. If storing fails, the text stays in memory, storing is retried and editors see "Not stored yet".** | A crash loses at most about 5 seconds, and only if no browser still has it open. |
| D6 | The connection token? | **Signed with a key derived from `APP_SECRET`, for one page, generation, user and session, valid 60 seconds. A new one is fetched for each connection, and sent in a message, never the address.** | `README.md` 3. Tokens in addresses end up in logs. |
| D7 | Checks on connecting? | **Origin must match `APP_BASE_URL`. Then the token, live session, two-step rule and edit permission, through the `permissions` module. Every refusal looks the same.** | Same rules in both processes. |
| D8 | How do access changes arrive? | **Database triggers send `NOTIFY` when anything used in access changes: users, sessions, two-step, organization settings, SBU and group membership, groups, spaces, grants, page moves and trash, restrictions, and draft generations. The message holds nothing.** | A command can't forget it. Notices in each command could be missed. |
| D9 | What happens then? | **Every open connection is rechecked, with edits held meanwhile. A full recheck also runs every 15 seconds and whenever listening reconnects. If a check fails, the connection is closed.** | Covers missed messages, and fails closed. |
| D10 | Who is shown as an editor? | **The server sets the name, initials and color, and refuses changes to another connection's presence. Two tabs of one person show once.** | A browser could claim any name. |
| D11 | Colors and initials? | **The first free of 16 readable colors, kept while the session has the page open. Initials are the first letters of the first and last words of the name, and the name appears on hover and keyboard focus.** | 4.1 and 4.2, with room above 12 editors. |
| D12 | Where do initials show? | **At the top of the editor. Readers of the published page don't see who is editing.** | 4.3. Being shown who edits isn't part of viewing. |
| D13 | Lost connection? | **"Reconnecting. Keep this tab open." Typing continues and merges. Leaving with unsent text gives a warning. Nothing is kept in the browser's storage.** | 4.4. |
| D14 | Refused or replaced while editing? | **The editor becomes read only, says why in general terms, and offers to copy your text.** A person who lost access learns nothing more about the page. | 4.5, without losing a person's own words. |
| D15 | Publishing? | **The browser waits until its edits are received. The web process checks permission, asks the collaboration process to store the draft, then publishes the stored draft in one transaction with a fresh check. Later edits stay in the draft. If the collaboration process can't be reached, publishing is refused.** | `README.md` 4 and 7.3. This replaces Phase 4 D17. |
| D16 | Publishing while others edit? | **A confirmation names them (4.7).** It is a warning only. | Someone may join as you confirm. |
| D17 | Who counts as a contributor? | **Anyone whose accepted edits changed the draft since the last publish.** Opening a page, or the editor tidying it, doesn't count. | 5.1. |
| D18 | Discarding? | **Anyone who can edit, after confirming a list of everyone whose edits would be lost. If someone else has edited since, it is refused and the list shown again. Late edits already accepted join the kept copy.** Audited, with IDs only. | 4.8. |
| D19 | Recovering? | **People who can edit the page see its discarded drafts for 30 days, can preview one and can make it the draft again. A current unpublished draft is first kept the same way. Deleted by the hourly cleanup, and when the page is purged.** | 4.8. Phase 8 reuses it for 5.3. |
| D20 | Bad content? | **The stored state may briefly be invalid, because merging can do that. JSON is kept only when valid, and publishing and copying refuse an invalid draft.** Anything outside the title and text also makes it invalid. | Editors repair most cases themselves. Readers can never get unchecked content. |
| D21 | Size limits? | **2 MB per message, 8 MB of Yjs state, and the existing 1 MB of content. Over a limit, editing stops with a message. 20 connections per person.** Discarding clears a full draft. Request rates wait for Phase 17. | Bounds memory. |
| D22 | Schema changes later? | **The browser states its editor schema version. A mismatch is refused with "Reload".** | An old editor would delete content it doesn't know. Phase 6 needs this. |
| D23 | One instance? | **The collaboration process takes a PostgreSQL advisory lock at start, and retries for 15 seconds. It exits if it loses the lock. Storing also checks the draft's version.** | `README.md` 3 allows one, and two would overwrite each other. |
| D24 | Calls from the web process? | **`POST /internal/store` to `COLLAB_INTERNAL_URL`, with a signed 30-second token made for that use only.** | The port will be reachable from browsers. |
| D25 | Browser address? | **New `COLLAB_PUBLIC_URL`, by default `ws://127.0.0.1:3101`. It must be `wss` when the site uses HTTPS.** | Phase 19 puts both behind one host. |
| D26 | Errors and logs? | **The collaboration process logs uncaught errors through the logger, then exits. Storing and checks catch their own errors, so Hocuspocus prints none of them.** | A database error can hold page content. Closes a Phase 1 issue. |
| D27 | Undo? | **Undoes only your own changes.** | Standard for shared editing. |
| D28 | Packages? | **Add `@tiptap/extension-collaboration`, `@tiptap/extension-collaboration-caret` 3.35.0 and `@tiptap/y-tiptap` 3.3.1, and make `@hocuspocus/provider` 4.9.0 a normal dependency.** All MIT, checked today. Not `@hocuspocus/transformer`. | It would add `y-prosemirror` beside `y-tiptap`, which does the same job. |
| D29 | DEV-001? | **Accept and record it.** Four moderate findings in development tools, about an esbuild server we don't run. | Open since Phase 0. Review when `drizzle-kit` is upgraded. |

## Tables

| Table | Change |
|---|---|
| `page_drafts` | Adds `state` (Yjs, empty until first opened) and `generation`. `content` may be empty only when there is a `state` |
| `discarded_drafts` | New: page, generation, title, content, state, schema version, editors, who discarded it and when, unique by page and generation |

- A generated migration for tables, and a custom one for the D8 triggers. Triggers on `users`, `user_sessions` and `pages` fire only for access columns and deletion, so recording session use stays quiet.
- Phase 4 drafts and versions are unchanged by the migration.

## Commands and queries

New: get a collaboration token, open a connection, store before publishing, get what a discard would lose, discard, list, preview and recover discarded drafts. Changed: get draft, publish, copy, restore, purge. Removed: save draft and the Phase 0 test document.

- Restoring from trash with a new title sets the draft title, which the document takes when next opened.

## Screens

The editor gains cursors, editor initials, connection status, publish and discard confirmations, and a read-only state. A new page lists discarded drafts and previews one.

## Security rules

- The collaboration process uses `requirePagePermission` with `page.edit`. It has no rules of its own.
- Only people who can edit receive a draft, its presence or its discarded copies.
- Hidden, missing, trashed and refused pages give one answer, over both HTTP and WebSocket.
- A removed person's connection closes before any later edit is sent to it.
- Tokens, names, titles and content are never logged or audited.
- No network call runs inside a transaction.

## Out of scope

Editor features and pasting (Phase 6), files (7), history and restore (8), comments (10), suggested edits, offline mode, presence for readers, request rates (17), the 100-user load test (18) and the reverse proxy (19).

## Tests

- **Unit:** tokens (expired, altered, wrong page, purpose or generation), initials in several languages, colors, JSON to Yjs and back for every node, invalid and hostile documents, configuration.
- **Integration:** two clients merge; offline edits merge once; Phase 4 drafts convert once, even when opened twice together; storing, failed storing, restart and shutdown; contributors; size limits; forged presence; wrong origin, token and schema version; second instance refused; publish during edits, repeated and with the process stopped; discard, late edits, old generations refused, recover, 30-day cleanup and purge; no content in logs.
- **Access loss:** every D8 cause, one test each, checks that the connection closes, a later edit is refused and nobody else is closed. Also with a lost `NOTIFY` and a lost listening connection. A test fails if a table used in access has no trigger.
- **Permission matrix:** every new operation and kind of actor, including connecting, compared with the page engine.
- **Twelve editors:** all end with identical text, and the delay is measured.
- **Browser:** two people edit and see each other; same initials; disconnect and reconnect; publish with the warning; a reader never sees the draft; access removed mid-edit; discard and recover; undo only your own changes.

## Validation checklist

- [ ] `npm ci`, lint, typecheck, build, `npm audit --omit=dev`
- [ ] Unit and integration tests, in PowerShell
- [ ] Browser tests, with `next dev` and against the production build, both on the test database
- [ ] `db:generate` reports no changes; migrations reviewed and applied over Phase 4 data
- [ ] Every operation is in the permission matrix and every page states its access
- [ ] Important rules broken on purpose are caught by tests
- [ ] `npm run dev`, and stopping it during an edit, loses nothing
- [ ] Time from an access change to disconnection measured
- [ ] No title, name, token or content in audit, outbox or logs
- [ ] No secret is in the repository
- [ ] CI passes after a push, otherwise reported as not run

## Required Phase Completion Report

`docs/Phase-5-Completion-Report.md`, with the same sections as before.
