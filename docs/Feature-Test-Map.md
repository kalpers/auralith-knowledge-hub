# Feature Test Map

Which tests cover each approved v1 feature in `Feature-Walkthrough.md` (Phase 18 D16). Checked 2026-11-29.

- **Browser** files are in `tests/e2e/`, and the quoted text is the test's title. **Integration** files are in `tests/integration/` and run on real PostgreSQL. **Unit** files sit beside the code in `src/`.
- `canonical` is `canonical-scenario.spec.ts`, and the number is its step. It follows `README.md` 10 from start to finish.
- Every read path is also in the permission matrix (`tests/integration/permissions/*-matrix.test.ts`), which fails if a protected command or query has no entry. The rows below don't list it again.
- Later and Not planned items (2.8, 3.10 equations, 12.3, 14.3, 15.x) have no tests. "Gap" lists what has no browser test and why that is acceptable, or what was added in Phase 18.

## Area 1: Spaces and SBUs

| ID | Feature | Browser | Integration | Unit | Gap |
|---|---|---|---|---|---|
| 1.1 | Only SBU admins create SBU spaces | spaces: "an SBU admin invites a member and creates a space they can open", "people who aren't admins can't reach admin pages"; canonical 1 | spaces/sbus-groups-spaces, permissions/space-matrix | | |
| 1.2 | One private personal space each | spaces: "a personal space is private until shared with a person" | spaces/sbus-groups-spaces, permissions/space-access | | |
| 1.3 | Company-wide spaces | spaces: "a company-wide space is readable by everyone" | spaces/sbus-groups-spaces | | |
| 1.4 | Sharing with another SBU per permission | spaces: "another SBU sees the space only after sharing" | permissions/space-access | space-permissions | |
| 1.5 | Archive, then delete by an organization admin without access | moves: "an SBU admin archives a space and reactivates it", "an organization admin deletes an archived space without seeing inside it" | spaces/moves-copies, permissions/space-move-matrix | | |
| 1.6 | Space moves with both SBUs' approval, audited | moves: "a space moves to another SBU once both SBUs and an organization admin agree" | spaces/moves-copies, permissions/space-move-matrix | move-copy-rules | |
| 1.7 | Personal spaces belong to no SBU | spaces: "a personal space is private until shared with a person" | spaces/sbus-groups-spaces | | |
| 1.8 | A copy holds the content; the owning SBU sets permissions | moves: "a space is copied into another SBU when its admin accepts" | spaces/moves-copies | move-copy-rules | |
| 1.9 | A leaver's personal space is archived | accounts: "deactivation ends a live session" (deactivation only) | spaces/sbus-groups-spaces ("are archived on deactivation and come back on reactivation…") | | The archiving itself is checked in integration only. It follows deactivation, with no screen of its own |
| 1.10 | Space copies skip hidden pages and need acceptance | moves: "a space is copied into another SBU when its admin accepts" | spaces/moves-copies | move-copy-rules | |
| 1.11 | Pages shared from an archived personal space stay readable; organization admins may delete it | | spaces/moves-copies ("can delete a leaver's personal space, and a returning person gets a new one (1.11, D6)"), permissions/space-access | | Integration only. Follows from 1.9 with no new screen |

## Area 2: Pages and page tree

| ID | Feature | Browser | Integration | Unit | Gap |
|---|---|---|---|---|---|
| 2.1 | One shared draft, readers see it after Publish | pages: "a writer publishes a page and a reader reads it", "readers never see the draft, and drafts are saved"; canonical 2 | pages/pages, collaboration/collaboration-server | | |
| 2.2 | Anyone who can edit can publish | pages: "a writer publishes a page and a reader reads it" | pages/pages, permissions/page-matrix | | |
| 2.3 | Pages nest to any depth | pages: "pages move by keyboard and by drag" | pages/pages | pages-rules | |
| 2.4 | Moves to another space take their children | moves: "a page tree moves to a space in another SBU, keeping its restrictions"; canonical 7 | spaces/moves-copies | move-copy-rules | |
| 2.5 | Copies with or without children, skipping hidden pages | pages: "a page is copied with the pages below it"; moves: "a page is copied to another space" | spaces/moves-copies, pages/pages | | |
| 2.6 | Titles unique in a space, used as slugs | pages: "a title in use is refused" | pages/pages | pages-rules | |
| 2.7 | Deleting sends one page to trash; children move up | pages: "a deleted page goes to the trash, its children move up, and it can be restored" | pages/pages | pages-rules | |
| 2.9 | Verified and Outdated tags with a valid-to date | home: "a page is verified, shows its tag in search, then needs review and its owner is reminded"; canonical 6 | pages/verification-tasks | verification-rules | |
| 2.10 | Restrictions stay on a move; refused if the mover can't view and edit all | moves: "a page tree moves to a space in another SBU, keeping its restrictions"; canonical 7 | spaces/moves-copies, permissions/space-move-matrix | move-copy-rules | |
| 2.11 | Renames redirect; links by page ID | pages: "a renamed page keeps its old address" | pages/pages | pages-rules | |
| 2.12 | Title clashes refused or asked for on restore and move | pages: "a title in use is refused"; import-export: "a ZIP is imported as published pages, after a clash is resolved" | pages/pages, spaces/moves-copies | pages-rules | |
| 2.13 | Space admins restore and purge trash; 90 days by default | pages: "a deleted page goes to the trash…"; hardening: "trash is kept as long as the setting says" | pages/pages, hardening/hardening | | Purging a page by hand is checked in integration only; the browser test covers restoring |
| 2.14 | Verifier, owner, date six months ahead, reminder 14 days before | home: "a page is verified…"; canonical 6 | pages/verification-tasks | verification-rules | |

## Area 3: Editor

| ID | Feature | Browser | Integration | Unit | Gap |
|---|---|---|---|---|---|
| 3.1 | Text formatting, lists, quotes, links | pages: "formatting and links are kept", "colors, alignment, status labels, expands and columns are kept" | pages/full-editor | full-editor | |
| 3.2 | Tables with merged cells, resizing, colors, sorting | pages: "two people change one table, and a reader sorts it" | pages/full-editor | full-editor | |
| 3.3 | Panels, expands, columns, code, status labels | pages: "colors, alignment, status labels, expands and columns are kept" | pages/full-editor | full-editor | |
| 3.4 | Tasks with assignee and due date, under My tasks | home: "a task shows on home and My tasks, and leaves when the page is restricted"; notifications: "a person given a task is told" | pages/verification-tasks | task-rules | |
| 3.5 | Pasted and dropped images and files, sizes, captions, alt text, video | files: "images are pasted, dropped and chosen, described, sized and published", "an image is resized by dragging" | files/files | file-rules | |
| 3.6 | Embeds from an allow list only | pages: "embeds load only from allowed sites, and only when asked" | pages/full-editor | full-editor | |
| 3.7 | Slash menu, mentions, Markdown shortcuts, emoji, shortcuts | pages: "the slash menu and Markdown shortcuts work by keyboard alone", "emoji are inserted by name and from the picker", "people who can view the page are mentioned and given tasks" | pages/full-editor | full-editor | |
| 3.8 | Rich paste from Word, Google Docs, Confluence | pages: "pasting keeps what the editor knows from Word, Google Docs and Confluence", "pasting from Word keeps bold, titles, colors, highlights and alignment" | | full-editor | |
| 3.9 | No raw HTML or scripts | pages: "diagrams are images, faulty ones show their text, and hostile ones run nothing"; files: "hostile files run nothing, whatever they are called"; hardening: "every screen and download carries the security headers" | pages/full-editor, pages/pages | full-editor, security-headers | |
| 3.10 | Mermaid diagrams | pages: "diagrams are images…", "only pages with a diagram load the code that draws them" | pages/full-editor | full-editor | |
| 3.11 | Phones: reading and commenting, basic editing | pages: "phones have basic editing, and everything can be read"; comments: "a commenter's inline comment, on a phone…"; look-and-feel: "on a phone, a page can be read, commented on and edited…" | | | |
| 3.12 | Drawn diagrams: shapes, flowcharts, mind maps, IT shapes | drawings: "a writer draws a flowchart, and a reader reads it in light and dark", "a mind map grows from the keyboard", "two people edit one drawing and see each other's selection", "React Flow is loaded only when a drawing is opened", "phones read drawings, and don't offer to edit them" | pages/canvas, collaboration/collaboration-server | canvas, live-rules, compare | |
| 3.12 | Cloud service libraries and uploaded icon packs (Phase 22) | drawing-icons: "an admin uploads an icon pack, and others can't open the screen", "a writer places a Snowflake service and an uploaded icon, and a reader sees both in light and dark", "a starting set adds a vendor's services below the drawing", "a retired pack leaves the palette but not drawings, and a deleted one leaves placeholders" | drawing-icons/drawing-icons, permissions/drawing-icon-matrix | drawing-icons (SVG cleaning, stored trees, pack reading), cloud-libraries | C4, org charts and data models are Later (D16) |

## Area 4: Live editing

| ID | Feature | Browser | Integration | Unit | Gap |
|---|---|---|---|---|---|
| 4.1 | Colored cursors with initials, full name on hover | pages: "two people edit together and see each other"; twelve-editors: "twelve editors see each other…" | collaboration/collaboration-server | live-rules | |
| 4.2 | Same initials told apart by color and name | twelve-editors (names on every cursor) | collaboration/collaboration-server | live-rules | Two people with the same initials are tested at the unit and integration level; the browser test checks names on cursors |
| 4.3 | Current editors' initials at the top; readers not shown | pages: "two people edit together and see each other"; twelve-editors; canonical 2 | collaboration/collaboration-server | | |
| 4.4 | Reconnecting notice, typing merges on reconnect | pages: "typing continues while the connection is lost, and merges afterwards" | collaboration/collaboration-server, collaboration/process | | |
| 4.5 | Removed access disconnects at once, unsynced edits refused | pages: "an editor whose access is removed is stopped at once"; canonical 5 | collaboration/access-loss | | Also measured under load (Phase 18 D7 c) |
| 4.6 | 12 editors a page, 100 users overall | twelve-editors | collaboration/collaboration-server ("keeps twelve editors identical") | | The 100-user load test is `npm run load` (`docs/Load-Testing.md`), run by hand, not in CI |
| 4.7 | Publishing while others edit warns and names them | pages: "publishing while others edit warns first, and names them"; twelve-editors: "one publishes while eleven others edit…" | pages/pages | | |
| 4.8 | Discarding the draft names those affected, recoverable 30 days | pages: "a draft is discarded by name, and recovered" | pages/pages | | |

## Area 5: Versions

| ID | Feature | Browser | Integration | Unit | Gap |
|---|---|---|---|---|---|
| 5.1 | Each publish makes a version with contributors and a note | versions: "a reader sees who published what and why, and reads an old version" | versions/versions | | |
| 5.2 | Compare any two versions | versions: "two versions are compared, and changes are reached by keyboard", "unchanged blocks can be hidden…" | versions/versions | compare | |
| 5.3 | Restore publishes the old content, with a warning first | versions: "restoring warns whose edits leave the draft…", "restoring is refused when someone else starts editing meanwhile" | versions/versions | | |
| 5.4 | Anyone who can view sees history | versions: "a reader sees who published what and why…", "old addresses lead to the history" | permissions/version-matrix | | |
| 5.5 | Space admins remove a sensitive version, audited | versions: "a space admin removes a version with its picture…", "only space admins reach removal…" | versions/versions, permissions/version-matrix | | |
| 5.6 | Versions kept forever | | versions/versions (the append-only trigger refuses changes) | | Nothing to do on a screen |

## Area 6: Comments

| ID | Feature | Browser | Integration | Unit | Gap |
|---|---|---|---|---|---|
| 6.1 | Page and inline comments with replies | comments: "a commenter comments on a page, the writer is told and replies…", "a commenter's inline comment…"; canonical 3 | comments/comments | comments | |
| 6.2 | Comment separate from edit permission | comments: "a commenter comments on a page…" (Reviewers have comment only) | permissions/comment-matrix | | |
| 6.3 | Commenters resolve and reopen inline threads | comments: "anyone who can comment resolves and reopens an inline thread" | comments/comments | | |
| 6.4 | Deleted text leaves the thread detached with its quote | comments: "deleting the commented text leaves the thread detached, with its quote" | comments/comments | comments | |
| 6.5 | Authors edit and delete their own; admins delete any, audited | comments: "authors edit and delete their own comments, and a space admin deletes anyone's" | comments/comments | | |
| 6.6 | Emoji reactions on pages and comments | comments: "reactions on pages and comments are added, named and taken back" | comments/comments | | |
| 6.7 | Draft inline comments for editors only until published | comments: "an editor's comment on the draft stays hidden from others until published" | comments/comments | | |

## Area 7: Files

| ID | Feature | Browser | Integration | Unit | Gap |
|---|---|---|---|---|---|
| 7.1 | Anyone who can view sees files; every download checked; S3 never public | files: "someone who loses access can't download any more" | files/files, files/storage, permissions/file-matrix | | |
| 7.2 | Size limit set by admins; risky types only download | files: "the size limit is set by organization admins…", "hostile files run nothing…" | files/files | file-rules | |
| 7.3 | Same filename makes a new version | files: "a file is replaced, and published pages keep their version until published again" | files/files | | |
| 7.4 | Previews for images, PDF, video, audio, text | files: "PDFs and text are previewed, and files download under their own name" | files/files | file-rules | |
| 7.5 | Optional ClamAV scanning | | files/files ("refuses and audits infected files", "refuses everything when the scanner can't be reached") | | Off by default, so no browser test. The integration test uses a stand-in scanner, or a real ClamAV when `TEST_CLAMAV_PORT` is set |
| 7.6 | Deleted files go to trash like pages | files: "files are renamed, trashed, restored and deleted for good" | files/files | | |

## Area 8: Search and finding

| ID | Feature | Browser | Integration | Unit | Gap |
|---|---|---|---|---|---|
| 8.1 | Titles, content, comments, labels, filenames, only what the reader can view | search: "a reader finds a published page by a word in it…", "restricting a child page removes it from search and quick find"; canonical 3, 4 | search/search, permissions/search-matrix | search-rules | |
| 8.2 | Filters | search: "an editor adds labels, a reader follows one and filters by it"; home: "a page is verified, shows its tag in search…" | search/search | search-rules | |
| 8.3 | Title matches first; Verified rises, Outdated sinks | | search/search ("filters by state, and Verified rises and Outdated sinks below title matches") | search-rules | Ordering is checked in integration, where the data is controlled |
| 8.4 | Ctrl+K quick find | search: "quick find works with the keyboard alone" | search/search | | |
| 8.5 | Shared labels, private favorites and recent | search: "an editor adds labels…", "a reader stars a page and a space, and sees their recent items" | search/search | | |
| 8.6 | English matching by default, exact words for others | search: "an admin sets search to exact words, and back" | search/search | | |

## Area 9: Sharing and notifications

| ID | Feature | Browser | Integration | Unit | Gap |
|---|---|---|---|---|---|
| 9.1 | Share sends a link only; tells the sharer who lacks access | notifications: "sharing tells those who can view the page, and who can't, for whom an admin is asked" | notifications/notifications | | |
| 9.2 | Watching pages and spaces, automatic for one's own pages | notifications: "watching a space covers its pages, and one can be silenced", "email choices and automatic watching are kept" | notifications/notifications | | |
| 9.3 | Kinds of notification | notifications: "a mention and a task each tell the person…", "a person given a task is told"; comments; home; canonical 3 | notifications/notifications, permissions/notification-matrix | notifications | |
| 9.4 | In-app always; email by choice; access rechecked | notifications: "restricting a page takes its notices off the list and the count", "email choices and automatic watching are kept"; canonical 4 | notifications/notifications, auth/account-emails | notifications | |
| 9.5 | Repeated publishes grouped | notifications: "someone watching a page gets one notice for repeated publishes, and opens it" | notifications/notifications | notifications | |

## Area 10: Permissions

| ID | Feature | Browser | Integration | Unit | Gap |
|---|---|---|---|---|---|
| 10.1 | Organization and SBU groups | spaces: "an organization admin manages a group used for access" | spaces/sbus-groups-spaces | | |
| 10.2 | Space permissions to SBUs, groups or people | spaces: "another SBU sees the space only after sharing"; canonical 4, 7 | permissions/space-access, permissions/space-matrix | space-permissions | |
| 10.3 | New SBU spaces: members view, comment, edit; admins administer | spaces: "an SBU admin invites a member and creates a space they can open"; canonical 1 | spaces/sbus-groups-spaces | | |
| 10.4 | Restrictions never grant; view passes to children, edit doesn't | pages: "a restricted page and its children vanish, and look like a missing page" | permissions/page-access, permissions/page-matrix | | |
| 10.5 | Editors restrict, without locking themselves out | pages: "a restricted page and its children vanish…"; canonical 4 | permissions/page-access | | |
| 10.6 | Admins can't open restricted pages but can remove restrictions | pages: "a space admin removes a restriction they can't open, and the owner is told"; canonical 7 | permissions/page-access, pages/pages | | |
| 10.7 | "Not found or no access" for both, with a request button | pages: "access can be requested, with the same answer for a missing page" | permissions/page-matrix | | |
| 10.8 | Removing someone from an SBU ends access at once | spaces: "removing someone from an SBU ends their access at once"; canonical 5 | spaces/sbus-groups-spaces, collaboration/access-loss | | |

## Area 11: Templates and macros

| ID | Feature | Browser | Integration | Unit | Gap |
|---|---|---|---|---|---|
| 11.1 | Templates by space, SBU and organization admins | templates: "an SBU admin makes a template…", "a space admin saves a page as a template, and an organization admin hides a starter" | templates/templates, permissions/template-matrix | template-rules | |
| 11.2 | Six starter templates | templates: "a page starts from a starter template" | templates/templates | template-rules | |
| 11.3 | Changing a template leaves pages alone | templates: "an SBU admin makes a template… changing the template leaves the page alone" | templates/templates | | |
| 11.4 | Six macros, each showing only what the reader may view | templates: "macros are inserted from the slash menu, and a reader sees only what they may view", "two editors see a macro one of them adds"; canonical 4 | pages/macros | macro-rules | |

## Area 12: Home and activity

| ID | Feature | Browser | Integration | Unit | Gap |
|---|---|---|---|---|---|
| 12.1 | Home: recent, favorites, watched updates, drafts, tasks, awaiting review | home: "home lists my drafts, watched updates, recent items and favorites, and drops a page once restricted (12.1)" (added in Phase 18), "a task shows on home and My tasks…", "a page is verified…" | permissions/home-matrix | | Drafts, watched updates, recent and favorites on home had no browser test before Phase 18 |
| 12.2 | Profiles | home: "a person sets a title and photo, and others see them on the profile" | auth/profiles | | |

## Area 13: Administration

| ID | Feature | Browser | Integration | Unit | Gap |
|---|---|---|---|---|---|
| 13.1 | First administrator by a command | accounts: "the first administrator is set up with a command" | auth/accounts | | |
| 13.2 | Invitations by email or a handed-over link | accounts: "an invited person signs in and out…"; most browser files use handed-over links | auth/accounts, auth/account-emails | | |
| 13.3 | Organization admins invite anyone, SBU admins into their SBU | spaces: "an SBU admin invites a member and creates a space they can open" | auth/accounts | | |
| 13.4 | Password rules, lockout, resets | accounts: "an admin hands over a reset link, and the user is told", "the public reset page says the same for anyone" | auth/sign-in ("locks after five failures, for longer each time…"), auth/accounts | auth-rules | Lockout and the password rules are checked in integration and unit tests. The sign-in screen shows the same refusal either way |
| 13.5 | Optional two-step sign-in, can be required | accounts: "two-step sign-in is set up and used", "required two-step sends people to set it up" | auth/sign-in, auth/accounts | auth-rules | |
| 13.6 | Leavers deactivated, never deleted; anonymized on request | accounts: "deactivation ends a live session" | auth/accounts, auth/profiles, comments/comments ("anonymizing…") | | Anonymizing is checked in integration only. A rare admin action on the user screen |
| 13.7 | Append-only audit log; SBU admins see their own; hidden titles stay hidden | hardening: "an SBU admin reads their SBU's audit log, and nothing more", "an organization admin filters the whole log and downloads it"; canonical 8 | permissions/audit-matrix, database/constraints, hardening/hardening | audit-rules, audit-event-definitions | |

## Area 14: Import and export

| ID | Feature | Browser | Integration | Unit | Gap |
|---|---|---|---|---|---|
| 14.1 | PDF and Markdown export of what the person may view, with export permission | import-export: "a page tree is exported to Markdown and PDF, without pages the person can't view"; canonical 4 | import-export/import-export, permissions/import-export-matrix | import-export | |
| 14.2 | Markdown and ZIP import | import-export: "a ZIP is imported as published pages, after a clash is resolved", "an import with a file that can't be read is stopped in the preview" | import-export/import-export | import-export | |
| 14.4 | Documented, tested backups of database and files | | backup/backup | roles | Command-line scripts with no screen. The load test also restores a backup before every run (Phase 18 D5) |

## Gaps found in Phase 18

- **Added:** a browser test for home's drafts, watched updates, recent items and favorites (12.1), including that a restricted page leaves all four.
- **Added:** the canonical scenario (`canonical-scenario.spec.ts`) and 12 editors in real browsers (`twelve-editors.spec.ts`).
- **Left as they are, with integration tests only:** a leaver's personal space being archived (1.9, 1.11), purging a page from trash by hand (2.13), ClamAV (7.5), result ordering (8.3), lockout and password rules (13.4), and anonymizing a person (13.6). None is a main workflow, and each is covered where its rule is enforced.
