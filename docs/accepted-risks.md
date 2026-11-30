# Accepted Technical Risks

Each entry needs owner approval and records an ID, scope, decision, controls and review triggers.

## ADMIN-001: Impersonation by an organization admin

| | |
|---|---|
| Scope | Phase 2, C3. An organization admin can make a password reset link and remove two-step sign-in, so they can sign in as a user and see that user's content. Without email they could also dismiss the user's notices. By changing the email address first, they could redirect emailed notices. |
| Decision | Accepted by the owner for v1, 2026-11-24. Reviewed with the audit viewer and kept, 2026-11-29 (Phase 17 D7). |
| Controls | Every step is audited. The user gets an in-app notice, and an email when email is on. A password reset keeps two-step sign-in and ends the user's sessions. Emailed and admin links work once and expire. Since Phase 17, every organization admin can see in the audit log each reset link, two-step removal and email change any admin made, and the runtime database role can't change or remove audit rows. |
| Review triggers | SSO, any new admin action on accounts, or a report of misuse. |

## TITLE-001: A refused title can reveal a hidden page

| | |
|---|---|
| Scope | Phase 4, C2. Titles are unique in a space (2.6, 2.12), so refusing one tells the person that a page has it, even a page they can't view. Phase 15: the import preview (14.2, D15) marks every clashing title in an upload, up to 500 at once. |
| Decision | Accepted by the owner, 2026-11-24. Import preview accepted by the owner, 2026-11-28. |
| Controls | Only people who can create or rename pages in the space can see a refusal or a clash. They can test one title at a time when creating or renaming, or up to 500 at once through the import preview. Messages say only that a title can't be used, never which page has it. |
| Review triggers | A change to 2.6, 2.12 or import (14.2), or a need to keep page titles secret from other editors of a space. |

## LIVE-001: A short gap before a disconnection

| | |
|---|---|
| Scope | Phase 5, C3. Between an access change and the notice of it reaching the collaboration process, a few milliseconds, an edit by the person losing access can still be accepted. |
| Decision | Accepted by the owner, 2026-11-25. |
| Controls | From the moment the notice arrives, edits wait until their author is rechecked. Every connection is also rechecked every 15 seconds and whenever listening reconnects. A failed check closes the connection. |
| Review triggers | A delay found to be longer than a second, more than one collaboration process, or a change to how notices are sent. |

## MOVE-001: A refused move can reveal a hidden child page

| | |
|---|---|
| Scope | Phase 14, C4. A move to another space is refused if the mover can't view and edit every page below the one moved (2.10), so the refusal tells them such a page exists. |
| Decision | Accepted by the owner, 2026-11-27. |
| Controls | Only people who can edit and delete the top page see the refusal. It says "Some pages below this one can't be moved by you", with no count, title or position. |
| Review triggers | A change to 2.10, or a need to keep the existence of restricted pages secret from editors of their parent. |

## DEV-001: esbuild advisory in development tools

| | |
|---|---|
| Scope | Four moderate findings in development dependencies, from esbuild advisory GHSA-67mh-4wv8-2f99 through `drizzle-kit`. It concerns esbuild's development server, which this project doesn't run. |
| Decision | Accepted by the owner, 2026-11-25. |
| Controls | `npm audit --omit=dev` must stay clean. npm's only fix is a downgrade of `drizzle-kit`, which is refused. |
| Review triggers | Any upgrade of `drizzle-kit`, or use of esbuild's development server. |

## PERF-001: The page screen is slower than its goal in a large installation

| | |
|---|---|
| Scope | Phase 16, D22. With 10,001 pages in 22 spaces, a page in a 500-page space takes about 506 ms on the production build, against the goal of 300 ms. The space sidebar accounts for about 85 ms; most of the rest is the page screen's other loads (comments, files, requests). The 200 KB size goal is met (171 KB). |
| Decision | Accepted by the owner for now, 2026-11-29, to be revisited in Phase 18's load validation. |
| Controls | The sidebar draws only open branches and uses the same filtered tree as the space home. The space home (228 ms) meets the goal. |
| Review triggers | Phase 18's load validation, a page screen measured over 1 second, or a new load added to the page screen. |
