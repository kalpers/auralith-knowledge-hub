# Phase 12: Templates and Macros Implementation Plan

**Status: approved by the owner, 2026-11-26. C1 to C3 and D1 to D23 as recommended.**

## Purpose

Space, SBU and organization admins make page templates (11.1), six original starter templates are offered (11.2), and a page made from a template is a copy that later template changes don't touch (11.3). Pages can hold six macros: table of contents, child pages, include page, pages by label, recently updated and file list. Each one shows only what the reader can view (11.4).

## Starting state, checked 2026-11-26

- Phase 11 is accepted, and the owner reports that CI passed on `c2efea3`. The only uncommitted change is the owner's acceptance edit to `docs/Phase-11-Completion-Report.md`.
- There is no `templates` module or table yet. `README.md` 5 already names a `templates` module.
- Content is at schema version 4 (`src/modules/pages/content.ts`). Versions 1 to 3 have frozen parsers (`content-v1.ts` to `content-v3.ts`). The web process and the collaboration process both check drafts with the same parser and the same editor extensions (`editor-extensions.ts`).
- Published content is drawn on the server by `src/components/page-content.tsx`. What content refers to (links, people, embeds, files) is worked out for the reader by `resolveReferences` in `pages.ts`, which uses `pageFilter` and the file rule.
- A new page starts with `EMPTY_CONTENT` in its draft (`createPage`). A copy gets new task IDs (`withTaskIds`), and embeds no longer allowed become links (`withoutEmbeds`).
- Labels (`page_labels`) and `listLabelPages` exist from Phase 11. Status labels (3.3) were built in Phase 6.
- Space permissions: `space.administer` includes everything, and the owner of a personal space holds it. SBU admins hold `sbu.*` permissions. Organization admins hold `organization.*`, `sbus.manage`, `groups.manage` and `users.*`, with no content access.
- The last migration is `0016_finding.sql`.

## Conflicts needing a decision

| ID | Conflict | Recommendation | Reason |
|---|---|---|---|
| C1 | The area table proposes "status" and a "labels list" as macros. The approved 11.4 lists table of contents, child pages, include page, pages by label, recently updated and file list. The walkthrough says the sections win, but the Phase 11 plan (C3) mentions "a labels list" macro. | **Build the six macros in 11.4. Status labels already exist as an editor item (3.3, Phase 6). There is no labels-list macro. The `/labels/<name>` screens from Phase 11 already list labels.** | The approved section wins over the table. |
| C2 | An included page shows that page's **current** published version. So a host page's text can change without a new version of the host, and an old version in history shows today's macro results. `README.md` 4 says readers see published versions. | **Accept this. Readers only ever see published versions. A macro's result isn't part of the host version. History and compare show a macro by its settings and say "Macros show current content".** | Macro results can't be frozen without storing what each reader could see. Storing it would break per-reader filtering (11.4). |
| C3 | Search, notifications and later export (14.1) must filter by what the reader can view. If included text went into the host page's search row, people who can view the host page but not the included page would find it. | **Macro results never enter search rows, notifications, the outbox or audit. The host page's search row holds only its own text. Export (Phase 15) works macros out for the exporting person.** | `README.md` 6. Each reader's view is computed when they read. |

## Decisions for the owner

### Macros

| ID | Question | Recommendation | Reason |
|---|---|---|---|
| D1 | How are macros stored? | **Content schema version 5 adds six block nodes: `tableOfContents`, `childPages`, `includePage`, `labelPages`, `recentPages` and `fileList`, each with checked settings and no content. Version 4's parser is frozen as `content-v4.ts`.** | Content already has one node type per block, each checked strictly. Every older version stays readable (`README.md` 4). |
| D2 | Where can a macro go? | **At the top level, in columns and in expand sections. Not in tables, lists, quotes or panels. Up to 20 macros a page, and up to 5 of them include page.** | Each macro is a block of its own. Limits keep reading a page cheap. |
| D3 | When are results worked out? | **On the server, for each reader, each time the page is read: on the page, an old version and an included page. Never stored. Each list checks access through `pageFilter` or the file rule, once per macro.** | 11.4. The same rule as every other read path. |
| D4 | What does the editor show? | **A card with the macro's name, its settings and an edit button. Results show after publishing.** Include page also shows the chosen page's title if the editor can view it. | The draft is shared by several editors, each with different access. Showing results in the editor needs a server call per macro, which can come later. |
| D5 | Table of contents? | **Headings in the page's own content, down to level 2, 3 (the default) or 4, linking to the headings. Headings get anchors from their text, numbered if repeated. Headings inside included pages aren't listed.** | Only the page's own text, so nothing about other pages shows. |
| D6 | Child pages? | **Child pages of the page the macro is on, to a depth of 1 (the default), 2 or 3, in tree order. Only published pages the reader can view, as links with titles. Up to 200.** A page hidden from the reader hides its own children in this list, as in the tree. | 11.4. Readers never see drafts, so pages never published aren't listed. |
| D7 | Include page? | **The editor chooses a page they can view, in any space. Readers who can view it see its current published version under its title, with a link. If it is missing, hidden, in the trash or never published, every reader sees the same note: "Not found or no access". An include inside an included page shows as a link only. A page can't include itself. Macros inside an included page act for that page (its children, its files). Inline comment highlights aren't shown. Files shown follow the included page's file rule.** | 11.4, 10.7. One level keeps the cost and the cycles bounded. |
| D8 | Pages by label? | **1 to 5 labels, matching pages that have all of them. Scope: this space (the default) or all spaces the reader can view, leaving out archived spaces as search does. Most recently published first. 10 by default, up to 50.** Only published pages the reader can view. | 11.4 with Phase 11's labels. |
| D9 | Recently updated? | **Pages published most recently, in this space (the default) or in all spaces the reader can view, leaving out archived ones. Shows title, space, who published and when. 10 by default, up to 50.** Only published pages the reader can view, never in the trash. | 11.4. The publish time is what readers see change. |
| D10 | File list? | **Files of the page the macro is on that the reader may see under the file rule (`permissions/file-access.ts`): name, size, date and download link. Newest first, up to 100.** Files that only the draft uses are never listed. | 11.4, 7.1. The same rule as the page's files. |
| D11 | Compare, search, notices? | **Compare shows a macro's settings, such as "Child pages, depth 2 → 3", never its results. Search's plain text gets nothing from a macro (C3). Notices about publishes don't change.** | C2 and C3. |
| D12 | Cost limits? | **Measured with the Phase 11 data set (10,000 pages): a page with 20 macros, 5 of them includes, opens within 500 ms for a typical reader.** | The same goal as search (Phase 11 D24). |

### Templates

| ID | Question | Recommendation | Reason |
|---|---|---|---|
| D13 | How are templates stored? | **One `templates` table: scope (`organization`, `sbu` or `space`), its SBU or space, name, description, content with schema version, created and changed by, times, and `version` for conflicts. Deleting a template removes the row and is audited.** | Templates aren't page versions, so they aren't append-only. 11.3: pages don't depend on them. |
| D14 | Who manages them (11.1)? | **New permissions: `templates.manage` (organization admins), `sbu.manage-templates` (SBU admins only, not organization admins) and `space.manage-templates` (part of `space.administer`, not granted on its own, so owners of personal spaces have it). Archived spaces' templates can't change.** | Permissions, never role names. 10.2's list of grantable permissions stays the same. |
| D15 | Who sees and uses them? | **When making a page in a space, the person sees that space's templates, its SBU's templates, the organization's and the starter templates. People who manage a scope see its list. A template is otherwise "Not found or no access".** | Templates can hold what a team writes, so they stay with the people who can make pages there. |
| D16 | What may a template hold? | **The page content schema without media, with no inline comment highlights, and up to 1 MB. Macros, links, mentions, tasks and allowed embeds are fine.** | Files belong to pages and follow the page's access (7.1). A template has no page, so its images would need a separate file rule. Images are added after making the page. |
| D17 | How are they edited? | **The same editor and extensions as pages, without live editing. One save at a time. The save checks `version` and reports a conflict if someone else saved first. Also "Save as template" on a page copies its current published version into a template the person manages. Images and comment highlights are left out, and the person is told.** | Templates change rarely, so live editing isn't worth it. A copy matches 11.3. |
| D18 | Starter templates (11.2)? | **Six templates written for this project: meeting notes, how-to, policy, project plan, decision and troubleshooting. They are defined in code and checked by a test against the schema. They are offered in every space, under "Starter". Organization admins can hide any of them in `/admin/settings`, and anyone who manages a scope can copy one into it and change the copy.** | They work in existing installations without a seed or a content migration, and new releases can improve them. Pages already made don't change (11.3). |
| D19 | Making a page from a template (11.3)? | **The New page form lets the person choose a template, Blank first. The draft starts with the template's content, with new task IDs, and embeds no longer allowed become links (as a copy does). The person types the title. The page keeps no link to the template, and the audit entry records the template's ID.** | 11.3. The same rules as copying a page. |
| D20 | Audit? | **Making, changing and deleting templates, and hiding or showing starter templates, are audited with the scope and name, never the content.** | `README.md` 7.9. |
| D21 | Names? | **1 to 100 characters, unique in each scope, with a description of up to 300. Up to 200 templates in each scope.** | Short lists that are easy to choose from. |

### General

| ID | Question | Recommendation | Reason |
|---|---|---|---|
| D22 | Package? | **None.** | Tiptap's free node views are enough for the macro cards. |
| D23 | Where on screen? | **Template lists at `/spaces/<id>/templates`, `/sbus/<id>/templates` and `/admin/templates`, a template editor, the template choice in New page, "Save as template" in the page's menu, and macros in the slash menu and insert menu with a settings dialog. Plain styling until Phase 16.** | The Phase 16 look-and-feel decision. |

## Tables

| Table | Change |
|---|---|
| `templates` | New: organization, scope, SBU or space, name, description, content, schema version, created and changed by and at, `version`. Unique name in each scope. A check that the scope matches which of the SBU or space is set |
| `organizations` | Adds `hidden_starter_templates` (a text array, empty by default) |

One generated migration, `0017_templates.sql`. Custom SQL only if Drizzle can't express the check. Neither table decides access to pages.

## Commands and queries

New: list templates for a new page, list templates of a scope, get, create, update and delete a template, save a page as a template, hide or show a starter template, and work out the macros on a page for a reader. Changed: create page (with a template), the page, old-version, compare and editor screens, search's plain text, and the collaboration process's schema (it uses the same parser).

## Screens

Listed in D23.

## Security rules

- Each macro list filters by what the reader can view, through `pageFilter` and the file rule, and joins the permission matrix test.
- Include page gives the same note for missing, hidden, trashed and never-published pages.
- Macro results are never stored, searched, notified, audited or logged.
- Template commands go through the new permissions. Making a page from a template keeps the existing create check.
- Template content is checked by the same parser on the server. No raw HTML.
- Organization admins manage organization templates without gaining content access. Save as template needs `page.view` on the page.
- The collaboration process accepts the new nodes through the same schema, so its rules match the web process.

## Out of scope

Export of macros (Phase 15), moves of pages with macros across spaces (14), verification and home (13), custom macros and charts (Later), space templates (Later, area 1), template placeholders and variables, previews of macro results in the editor, and the visual design (16).

## Tests

- **Unit:** the version 5 parser and its limits, version 4 content still readable, heading anchors, starter templates valid against the schema, macro settings, template names and content rules (no media).
- **Integration:** each macro for every kind of reader, including restricted ancestors, the trash, never-published pages, archived spaces, draft-only files and includes one level down. Template permissions for each scope, conflicts, archived spaces. A page made from a template unchanged when the template changes or is deleted. Save as template leaving out media. Audit without content. Search rows holding no macro results.
- **Permission matrix:** every template operation and every macro read path, for every kind of actor, including an organization admin without content access and an admin excluded by a restriction.
- **Browser:** an SBU admin makes a template and an editor makes a page from it; changing the template leaves the page alone; inserting each macro from the slash menu and publishing; a reader doesn't see a restricted child page in child pages, include page, pages by label or recently updated; two editors editing a page with macros at once.

## Validation checklist

- [ ] `npm ci`, lint, typecheck, build, `npm audit --omit=dev`
- [ ] Unit and integration tests, in PowerShell
- [ ] Browser tests, with `next dev` and against the production build
- [ ] `db:generate` reports no changes. The migration is reviewed and applied over Phase 11 data
- [ ] Every operation is in the permission matrix and every page states its access
- [ ] Important rules broken on purpose are caught by tests
- [ ] Measured: a page with 20 macros on the Phase 11 data set (D12)
- [ ] No page or template content in audit, outbox or logs, and no secret in the repository
- [ ] CI passes after a push, otherwise reported as not run

## Required Phase Completion Report

`docs/Phase-12-Completion-Report.md`, with the same sections as before.
