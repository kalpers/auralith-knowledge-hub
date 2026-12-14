# Feature Walkthrough

The Confluence-style features to review with the owner, one area at a time. All 15 areas were approved on 2026-11-24.

The sections below the table hold the approved decisions. Where they differ from the table, the sections win.

| Area | Proposed v1 | Proposed Later | Approved |
|---|---|---|---|
| 1. Spaces and SBUs | SBUs, SBU admins, spaces, space home, share a space with another SBU, archive, personal spaces | Space templates | Yes, 2026-11-24 (see below) |
| 2. Pages and page tree | Create, nest, drag to move, copy, drafts, publish, trash and restore, page links that survive renames, verified and outdated tags with a valid-to date | Folders, live docs without publishing, page approvals | Yes, 2026-11-24 (see below) |
| 3. Editor | Text formatting, lists, tasks, tables, media, code, panels, expand, columns, status labels, links, emoji, slash menu, keyboard shortcuts, rich paste, allow-listed embeds, Mermaid diagrams | Equations, table formulas, smart link previews, C4 diagrams, org charts, data models | Yes, 2026-11-24 (see below) |
| 4. Live editing | Shared drafts, initials markers, presence, reconnect | Suggested edits | Yes, 2026-11-24 (see below) |
| 5. Versions | History, compare, restore, change notes | Scheduled publishing | Yes, 2026-11-24 (see below) |
| 6. Comments | Page comments, inline comments, replies, resolve, reactions | Comment export | Yes, 2026-11-24 (see below) |
| 7. Files | Upload, versions, preview images and PDFs | Office previews, search inside files | Yes, 2026-11-24 (see below) |
| 8. Search and finding | Full-text search, filters, labels, recent, favorites | Saved searches | Yes, 2026-11-24 (see below) |
| 9. Sharing and notifications | Share with a person or group, mentions, watch page or space, in-app and email | Email digests, chat integrations | Yes, 2026-11-24 (see below) |
| 10. Permissions | Groups, global and space permissions, page restrictions, access requests | Permission inspection tool | Yes, 2026-11-24 (see below) |
| 11. Templates and macros | Page templates, table of contents, child pages, include page, status, labels list | Custom macros, charts | Yes, 2026-11-24 (see below) |
| 12. Home and activity | Home feed, drafts, tasks assigned to me, profiles | Page analytics | Yes, 2026-11-24 (see below) |
| 13. Administration | Users, groups, password reset, audit log, settings | SSO, automation | Yes, 2026-11-24 (see below) |
| 14. Import and export | PDF and Markdown export, Markdown import | Confluence import, Word import and export, backups in the app | Yes, 2026-11-24 (see below) |
| 15. Other content | None | Blog posts, public API, AI features (whiteboards and databases: No) | Yes, 2026-11-24 (see below) |

## Area 1: Spaces and SBUs

Owner answers, 2026-11-24:

| ID | Decision |
|---|---|
| 1.1 | Only SBU admins create SBU spaces. They cannot delegate this. |
| 1.2 | Every user has one personal space. It is private until shared. |
| 1.3 | Company-wide spaces exist. Each is owned by one SBU and shared read-only with everyone. |
| 1.4 | Sharing with another SBU grants view, comment or edit, chosen per share. |
| 1.5 | A space is archived first. Only an organization admin can permanently delete it, without gaining access to its content. |
| 1.6 | An organization admin can move a space to another SBU with approval from both SBUs' admins, and the move is audited. Sharing and copying are offered as alternatives to moving. |

| 1.7 | A personal space belongs only to its user, not to an SBU. |
| 1.8 | A copy to another SBU contains the page content. The admin of the SBU that owns the copy sets its permissions. |
| 1.9 | When a user leaves, their personal space becomes inactive and archived. |

## Area 2: Pages and page tree

Owner answers, 2026-11-24:

| ID | Decision |
|---|---|
| 2.1 | Follow Confluence: edits autosave to one shared draft, and readers see them after Publish. |
| 2.2 | Anyone who can edit a page can publish it. |
| 2.3 | Pages nest to any depth. |
| 2.4 | A page can move to another space. All its child pages go with it, and the receiving SBU sets the permissions. |
| 2.5 | A page can be copied with or without its child pages, skipping those the copier can't view. The copy shows where it came from to people who can view the original. |
| 2.6 | Page titles are unique within a space and are used as the page slug. |
| 2.7 | Deleting a page sends only that page to the trash. Its child pages move up a level. |
| 2.8 | Folders come later. |
| 2.9 | Pages can be tagged Verified or Outdated. A valid-to date prompts someone to check that the information is still current. |

## Follow-ups for areas 1 and 2

Approved by the owner, 2026-11-24:

| ID | Decision |
|---|---|
| 1.10 | Copying a space leaves out pages the copier can't view, and the target SBU's admins must accept the copy. |
| 1.11 | Pages shared from an archived personal space stay readable by the people they were shared with. An organization admin can permanently delete the space, as in 1.5, but can't transfer it. |
| 2.10 | Page restrictions stay with a page when it moves; the receiving space's admins can then change them. A move is refused if the mover can't view and edit every child page. The mover needs delete permission in the source space and create permission in the target. |
| 2.11 | A renamed page gets a new slug and its old slug redirects. Links between pages are stored by page ID. A new page may take an old slug, which ends that redirect. |
| 2.12 | A title is refused if its slug is already used in the space. Restoring or moving a page asks for a new title if there is a clash. Titles in any language are supported. |
| 2.13 | Space admins can restore or purge trash, which empties after 90 days by default. |
| 2.14 | Verifying sets a verifier, a page owner and a valid-to date, 6 months ahead by default. The owner is reminded 14 days before. After the date the page shows "Needs review" until someone with edit permission verifies it again or marks it Outdated. Publishing a change does not extend the date. |

## Area 3: Editor

Approved by the owner as recommended, 2026-11-24:

| ID | Decision |
|---|---|
| 3.1 | Headings, bold, italic, underline, strikethrough, text color and highlight, alignment, lists, quotes, dividers and links. |
| 3.2 | Tables with header rows and columns, merged cells, resizing, cell colors and sorting. No formulas in v1. |
| 3.3 | Info, warning, success and error panels, expand sections, columns, code with syntax highlighting, and status labels. |
| 3.4 | Task checkboxes with an assignee and due date, collected under My tasks. |
| 3.5 | Paste or drag images and files, with resize, captions and alt text. Video is an uploaded file with a player. |
| 3.6 | Embeds only from sites on a list organization admins allow. |
| 3.7 | Slash menu, @mentions, Markdown shortcuts, emoji and keyboard shortcuts. |
| 3.8 | Pasting from Word, Google Docs or Confluence keeps headings, lists, tables and links, and drops unsupported styling. |
| 3.9 | No raw HTML or scripts in pages. |
| 3.10 | Mermaid diagrams in v1; equations later. |
| 3.11 | On phones, reading and commenting work fully, with basic editing. Full editing on tablets and desktops. |
| 3.12 | Drawn diagrams: a block in a page where shapes are placed and connected, for flowcharts, mind maps and architecture, edited live by several people. Cloud service libraries (AWS, Azure, Microsoft, Databricks and others) use our own icons; organization admins may upload official icon packs. Added by the owner, 2026-12-13 (Phases 21 and 22). It is not a whiteboard (15.2). C4 diagrams, org charts and data models come later (owner, 2026-12-14, Phase 22 D16). |

## Area 4: Live editing

Approved by the owner as recommended, 2026-11-24:

| ID | Decision |
|---|---|
| 4.1 | Each editor has a colored cursor with their initials, and their full name on hover. The color stays the same for the session. |
| 4.2 | People with the same initials are told apart by color and full name on hover. |
| 4.3 | Current editors' initials show at the top of the page. Readers aren't shown to others. |
| 4.4 | On a lost connection, a clear Reconnecting notice shows. Typing continues and merges on reconnect, with a warning not to close the tab. No full offline mode. |
| 4.5 | An editor whose access is removed is disconnected at once, and unsynced edits are refused. |
| 4.6 | Tested to 12 editors per page and 100 users overall. |
| 4.7 | Publishing while others edit is allowed, with a warning naming who is still editing. |
| 4.8 | Discarding the shared draft is allowed with confirmation, naming whose edits would be lost. The draft stays recoverable for 30 days. |

## Area 5: Versions

Approved by the owner as recommended, 2026-11-24:

| ID | Decision |
|---|---|
| 5.1 | Each publish makes a version, with its contributors and an optional change note. |
| 5.2 | Any two versions can be compared, with additions and removals highlighted. |
| 5.3 | Restoring publishes the old content as a new version; history is never rewritten. An unpublished draft triggers a warning first and stays recoverable as in 4.8. |
| 5.4 | Anyone who can view the page can see its history. |
| 5.5 | Space admins can remove a version that holds something sensitive, with a reason and an audit entry. The current version can't be removed. |
| 5.6 | Versions are kept forever by default. |

## Area 6: Comments

Approved by the owner as recommended, 2026-11-24:

| ID | Decision |
|---|---|
| 6.1 | Comments at the bottom of the page and inline comments on selected text, both with replies. |
| 6.2 | Anyone with comment permission can comment. It can be separate from edit permission. |
| 6.3 | Anyone who can comment can resolve and reopen inline threads. |
| 6.4 | If commented text is deleted, the thread is kept and listed as detached, with the original quote. |
| 6.5 | Authors edit or delete their own comments, marked edited. Space admins can delete any, audited. Replies remain. |
| 6.6 | Emoji reactions on pages and comments. |
| 6.7 | Inline comments on drafts are visible only to people who can edit. They become visible to readers on publish if the text is still there. |

## Area 7: Files

Approved by the owner as recommended, 2026-11-24:

| ID | Decision |
|---|---|
| 7.1 | Anyone who can view a page can see its files. Every download checks permission, and S3 files are never public. |
| 7.2 | 100 MB per file by default, set by organization admins. Any type is allowed, but risky ones (HTML, scripts, SVG) only download and never run in the browser. |
| 7.3 | Uploading the same filename again on a page makes a new version; older ones are kept. |
| 7.4 | Previews for images, PDF, video, audio and text. Office files download. |
| 7.5 | Optional ClamAV virus scanning, off by default, with a documented warning. |
| 7.6 | Deleted files go to the trash with the same rules as pages. |

## Area 8: Search and finding

Approved by the owner as recommended, 2026-11-24:

| ID | Decision |
|---|---|
| 8.1 | Search covers titles, published content, comments, labels and filenames, limited to what the user can view. |
| 8.2 | Filters: SBU, space, author, label, date, type and verified status. |
| 8.3 | Title matches rank first, then relevance. Verified pages rise and Outdated ones sink. |
| 8.4 | Ctrl+K quick find for pages, spaces and recent items. |
| 8.5 | Labels are shared. Favorites and recent items are private. |
| 8.6 | English word matching by default, set per organization. Other languages match exact words. |

## Area 9: Sharing and notifications

Approved by the owner as recommended, 2026-11-24:

| ID | Decision |
|---|---|
| 9.1 | Share sends a link and doesn't grant access. If the recipient lacks access, the sharer is told and can ask an admin. Personal space owners can grant access themselves. |
| 9.2 | Pages and spaces can be watched. Pages a user creates or edits are watched automatically, which can be turned off. |
| 9.3 | Notifications: mentions, replies, task assignments, shares, published changes on watched items, access requests and verification reminders. |
| 9.4 | In-app always; email through SMTP if configured, with per-person choices. Access is rechecked before sending. |
| 9.5 | One person's repeated publishes are grouped into one notice. |

## Area 10: Permissions

Approved by the owner as recommended, 2026-11-24:

| ID | Decision |
|---|---|
| 10.1 | Organization groups are managed by organization admins, and SBU groups by SBU admins. |
| 10.2 | Space permissions: view, comment, create/edit, delete, export and administer, granted to SBUs, groups or people. |
| 10.3 | In a new SBU space, SBU members can view, comment and edit; only SBU admins administer. |
| 10.4 | Page restrictions limit who can view or edit and never grant beyond the space. View passes to child pages; edit doesn't. |
| 10.5 | Anyone who can edit a page can restrict it, and they can't lock themselves out. |
| 10.6 | SBU and space admins can't open restricted pages automatically, but they can remove a restriction, which is audited and notifies the page owner. |
| 10.7 | Without access, a page shows "Not found or no access", identical whether or not it exists, with a request button. Requests go to the space admins only if the page exists. |
| 10.8 | Removing a person from an SBU ends their access through it at once. Their direct grants are listed for the admin to review. |

## Area 11: Templates and macros

Approved by the owner as recommended, 2026-11-24:

| ID | Decision |
|---|---|
| 11.1 | Templates are made by space admins for a space, SBU admins for an SBU and organization admins for everyone. |
| 11.2 | Ten original starter templates: meeting notes, how-to, policy, project plan, decision, troubleshooting, retrospective, requirements, runbook and status report (four added with owner approval, 2026-11-30). |
| 11.3 | Changing a template doesn't change existing pages. |
| 11.4 | Macros in v1: table of contents, child pages, include page, pages by label, recently updated and file list. Each shows only what the reader can view. |

## Area 12: Home and activity

Approved by the owner as recommended, 2026-11-24:

| ID | Decision |
|---|---|
| 12.1 | Home shows recent, favorites, watched updates, my drafts, my tasks and pages awaiting my review. |
| 12.2 | Profiles show name, initials, photo, title, SBUs and recent work the viewer can see. |
| 12.3 | Page view counts come later. |

## Area 13: Administration

Approved by the owner as recommended, 2026-11-24:

| ID | Decision |
|---|---|
| 13.1 | The first administrator is created by a command at install. |
| 13.2 | Users are added by email invitation if SMTP is set up, or a one-time link the admin hands over. |
| 13.3 | Organization admins invite anyone; SBU admins invite into their own SBU. |
| 13.4 | Passwords: 12 characters minimum, common passwords refused, lockout after repeated failures, reset by email or admin link. |
| 13.5 | Optional two-step sign-in with an authenticator app. Organization admins can require it. |
| 13.6 | Users who leave are deactivated, never deleted. Their name stays on their work and can be anonymized on request. |
| 13.7 | The audit log is append-only. Organization admins see all events and SBU admins their own SBU's, never page content. Titles of restricted pages are hidden. |

## Area 14: Import and export

Approved by the owner as recommended, 2026-11-24:

| ID | Decision |
|---|---|
| 14.1 | Export a page or page tree to PDF and Markdown, only pages the person can view. Needs export permission. |
| 14.2 | Markdown files or a ZIP can be imported in v1. |
| 14.3 | Confluence import is the first phase after v1. |
| 14.4 | Documented, tested backup scripts cover the database and files together. |

## Area 15: Other content

Approved by the owner as recommended, 2026-11-24:

| ID | Decision |
|---|---|
| 15.1 | Blog posts come later. |
| 15.2 | Whiteboards and databases are not planned. |
| 15.3 | A public API and webhooks come later, after SSO. |
| 15.4 | AI features come later, optional and off by default. |
