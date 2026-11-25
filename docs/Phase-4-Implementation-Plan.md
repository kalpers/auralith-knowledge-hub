# Phase 4: Pages and Tree Implementation Plan

**Status: approved by the owner, 2026-11-24 (C1 to C6 and D1 to D22 as recommended).**

## Purpose

People write, publish, arrange, copy, restrict, trash and restore pages in a space (2.1 to 2.3, 2.5 to 2.7, 2.11 to 2.13, 10.4 to 10.7), with a basic editor for one person at a time.

## Starting state, checked 2026-11-24

- Phase 3 is accepted, and CI passed on `dc7c045`, as reported by the owner.
- `src/modules/permissions/space-access.ts` is the only definition of space access. There are no pages.
- Accepted risk ADMIN-001 is recorded. DEV-001 is undecided.

## Conflicts needing a decision

| ID | Conflict | Recommendation | Reason |
|---|---|---|---|
| C1 | 2.13 purges trash, but `README.md` 7.2 allows removing published versions only under 5.5. | **Allow purging a page to delete its versions, audited, and add this exception to `README.md` and `CLAUDE.md`.** | 2.13 can't work otherwise. |
| C2 | 2.6 and 2.12 refuse a title already used in the space, so a refusal can reveal that a hidden page has it. `README.md` 6 says hidden and missing look the same. | **Keep 2.12, with a message that the title "can't be used", and record this as an accepted risk.** Alternative: add a number to the address instead of refusing, which changes 2.6 and 2.12. | Only people who can create pages in the space can see it, and only by guessing a title. |
| C3 | 2.7 moves a deleted page's children up, and 10.4 passes view restrictions down. Deleting a restricted page would expose its children. | **Children keep every view restriction they inherited**, as restrictions of their own. | Deleting should never widen access. |
| C4 | `README.md` 4 stores drafts as Yjs documents, but live editing is Phase 5. | **Store the draft as validated JSON with a version check now. Phase 5 converts drafts to Yjs.** | Yjs without the collaboration process would add risk and no benefit. `README.md` holds from Phase 5. |
| C5 | 10.7 sends access requests to space admins only, but under 10.6 they can't open a restricted page or add someone to its restriction. | **Also send requests for a restricted page to its owner**, who can add the person. | Otherwise the only answer to a request is removing the restriction for everyone. This extends 10.7. |
| C6 | `README.md` 4 writes search text and outbox rows when publishing. Search is Phase 11 and notifications Phase 9. | **Leave both until those phases.** Phase 11 builds search text from stored versions. | Nothing would read them. |

## Decisions for the owner

| ID | Question | Recommendation | Reason |
|---|---|---|---|
| D1 | Addresses? | **`/spaces/{id}/pages/{slug}`.** Old slugs redirect, but only for people who can view the page. | 2.11, without revealing hidden pages. |
| D2 | Slugs? | **Normalized, lowercase letters and digits of any language joined by hyphens, up to 100 characters. A title with no letters or digits is refused.** Unique among untrashed pages. | 2.12. |
| D3 | When does a new title apply? | **On publish, with the content.** The first title reserves its slug at creation. | Readers see published versions only. |
| D4 | Who sees an unpublished page? | **People who can edit it.** Its published children appear under their nearest visible ancestor. | Readers never see drafts. |
| D5 | Page permissions? | **View, comment, edit, delete and export come from the space. View needs every view restriction on the page and its ancestors; edit also needs the page's own edit restriction; delete needs edit.** | 10.4 and `README.md` 6. |
| D6 | How is a restriction stored? | **As sets of people and groups. A page can have several, and a person must be in each.** A page's own set is edited by users; kept sets (C3) are listed separately and can be removed by the same people. | Combining sets into one would change who has access. |
| D7 | Who can restrict? | **Anyone who can edit the page. The person setting it must remain able to view and edit.** Space admins can only remove. | 10.5 and 10.6. |
| D8 | What do space admins see of a restricted page they can't open? | **A list in space settings: that a page is restricted, since when and by whom, with no title.** Removing is audited and notifies the owner. | 10.6 and 13.7. |
| D9 | Who is the page owner? | **The creator. Phase 13 lets it change.** If the owner is inactive, notices go to nobody. | 2.14 defines the owner later, but 10.6 needs one now. |
| D10 | Access requests? | **The "Not found or no access" page has a request button with an optional note, up to 500 characters. The result is always the same. One open request per person and page.** Admins can dismiss a request or open access settings. Shown in the app only. | 10.7. Phase 9 adds email. |
| D11 | Tree order? | **Parent and position, changed under a lock on the space.** Moves into a page's own descendants are refused. Drag and drop, plus a keyboard move dialog. | 2.3. One lock keeps simultaneous moves correct. |
| D12 | Moving in a space? | **Needs edit on the page and the new parent. If it would widen who can view, the mover also needs edit on the old parent and must confirm.** Own and kept restrictions stay. | 2.10. Moving out from under a restricted parent must not be a way around it. |
| D13 | Copying? | **Copies the published version, or the draft if it was never published and the copier can edit it. The copy is unpublished, named "Copy of ...", owned by the copier, and keeps the original's effective view restrictions.** Pages the copier can't view are skipped along with everything below them. | 2.5. An unrestricted copy would leak. |
| D14 | Trash? | **Trashing needs delete permission. A page keeps its restrictions, frees its slug, and returns to its old parent, or the top level if that is gone.** Restoring with a clashing title asks for a new one. Only space admins see the trash, and only titles of pages they could view. | 2.7, 2.12 and 2.13. |
| D15 | Emptying trash? | **Hourly, pages trashed over 90 days ago, in small batches.** The period is a constant until Phase 17. | 2.13. |
| D16 | What does a version hold now? | **Title, content, schema version, publisher, contributors, optional change note and time.** No history screen until Phase 8. | 5.1. Contributors can't be worked out later. |
| D17 | Editing by two people? | **Drafts save a second after typing stops. A save based on an old draft is refused, and the editor offers to copy your text or reload.** | Nothing is overwritten silently until Phase 5. |
| D18 | Editor content? | **Paragraphs, headings 1 to 4, bold, italic, underline, strikethrough, inline code, lists, quotes, dividers and links.** | A usable base. Phase 6 adds the rest. |
| D19 | Links? | **Page links hold a page ID. Other links allow only `http`, `https` and `mailto`.** A link to a page the reader can't view shows its text with no address, the same as a link to a missing page. | `README.md` 7.8. |
| D20 | Checking content? | **The server checks it against schema version 1, at most 1 MB and 100 levels deep, and renders it with React.** Unknown nodes, marks or attributes are refused. | No raw HTML anywhere. |
| D21 | Repeated requests? | **Publish, copy and move take an idempotency key.** | `README.md` 7.5. |
| D22 | Packages? | **`@tiptap/core`, `react`, `pm` and `starter-kit`, one exact version, MIT.** Drag and drop uses the browser's own. | Licenses in the dependency tree were checked today. |

## Tables

| Table | Purpose |
|---|---|
| `pages` | Space, parent, position, title, slug, owner, current version, copied from, trashed time and who, version |
| `page_drafts` | Page, title, content, schema version, editors since the last publish, version |
| `page_versions` | Append-only: page, number, title, content, schema version, publisher, contributors, note |
| `page_slugs` | Old slugs and their page |
| `page_restrictions` | Page, kind (`view`, `edit`), source (`own`, `kept`), who set it |
| `page_restriction_members` | Restriction, user or group |
| `access_requests` | Page, requester, note, status |

- Triggers refuse changes to `page_versions`, except deletion as part of a purge (C1).
- A parent must be in the same space, by a foreign key on space and page together.
- `account_notices` gains kinds for a removed restriction and an access request.

## Screens

Space home with the page tree, a page, the editor, copy and move dialogs, restrictions, trash, restricted pages and access requests in space settings, and the "Not found or no access" page with its request button.

## Security rules

- Page access is one SQL definition built on the Phase 3 one, used for single checks, trees and lists.
- A page, its children, counts, breadcrumbs, links, copy origin and redirects are all filtered.
- Saving, publishing, moving, copying, restricting and trashing check access again in their own transaction.
- Audit holds page IDs, never titles, notes or content.

## Out of scope

Live editing and presence (Phase 5), the full editor (Phase 6), files (7), version history (8), email and watching (9), comments (10), search (11), moves between spaces and archiving (14), folders, page ownership changes and verification (13).

## Tests

- **Unit:** slugs in several languages, content validation and hostile content, link checking, tree moves, restriction sets.
- **Integration:** the page engine against combinations of space permission, nested view and edit restrictions, groups, status and publishing, compared with a separately written rule; lists equal single checks; every command's success, refusal, audit and rollback; no widening of access by delete, restore, move or copy; simultaneous moves, publishes, title clashes and saves; append-only versions; purging; identical results for hidden, missing and trashed pages, redirects and access requests.
- **Permission matrix:** every new operation and kind of actor, including a person excluded by a restriction, a space admin excluded by one, and a reader of an unpublished page.
- **Browser:** write, publish and read; a reader never sees the draft; rename and follow the old address; move by drag and by keyboard; copy a tree; trash and restore; restrict a page and its children vanish for a reader; a space admin removes a restriction; request access; a conflicting save.

## Validation checklist

- [ ] `npm ci`, lint, typecheck, build, `npm audit --omit=dev`
- [ ] Unit and integration tests, in PowerShell
- [ ] Browser tests, with `next dev` and against the production build
- [ ] `db:generate` reports no changes; migrations reviewed and applied over Phase 3 data
- [ ] Every operation is in the permission matrix and every page states its access
- [ ] Important rules broken on purpose are caught by tests
- [ ] No title, note or content in audit, outbox or logs
- [ ] No secret is in the repository
- [ ] CI passes after a push, otherwise reported as not run

## Required Phase Completion Report

`docs/Phase-4-Completion-Report.md`, with the same sections as before.
