# Auralith Knowledge Hub

Auralith Knowledge Hub is a self-hosted, open source place for teams to document and share information. Pages live in spaces, spaces belong to Strategic Business Units (SBUs) or to one user, and several people can edit a page at once.

**Status: approved by the owner, 2026-11-24.**

This file is the architecture contract. `docs/Feature-Walkthrough.md` holds the approved features (IDs such as 2.10 refer to it), and `docs/Roadmap.md` holds the phases. If this file conflicts with an approved feature decision, stop and raise it.

## 1. Scope

- One organization per installation, with many SBUs. 10 to 100 users.
- Every page, file and API needs sign-in, except sign-in itself, invitation, password reset and the health check.
- Original design and text. No Atlassian branding, icons or copy.
- License: AGPL-3.0.
- Not in v1: guests, public pages, SSO, blog posts, public API, AI features. Not planned: whiteboards, databases.

## 2. Technology

| Concern | Choice |
|---|---|
| Web application | Next.js (App Router), React, TypeScript, Tailwind CSS |
| Database | PostgreSQL 17, Drizzle ORM, generated migrations |
| Validation | Zod |
| Authentication | Auth.js Credentials, isolated in the auth module so SSO can be added |
| Editor | Tiptap open source packages only (MIT) |
| Live editing | Yjs and Hocuspocus (MIT) |
| Search | PostgreSQL full-text search |
| Files | `FileStorageService` with local disk and S3 adapters |
| Tests | Vitest, real PostgreSQL integration tests, Playwright |
| Packaging | npm, Docker Compose |

No Redis, Elasticsearch, message broker, second database or separate API server without an approved change.

## 3. Processes

```text
Browser --HTTPS------> Web process (Next.js) ------------> PostgreSQL
   |                      |                                    ^
   |                      +--> FileStorageService (disk or S3) |
   |                                                           |
   +-----WebSocket-----> Collaboration process (Hocuspocus) ---+
```

- One repository and one npm package with two entry points. Exactly one instance of each process runs.
- Both processes use the same domain modules for permission checks. Neither has its own copy of the rules.
- The browser gets a short-lived, single-page collaboration token from the web process. The collaboration process checks current permission when a connection opens.
- Permission changes reach the collaboration process through PostgreSQL `LISTEN/NOTIFY`, delivered at commit. It rechecks and disconnects affected users at once. A periodic recheck covers missed notifications.
- The web process reads imports and draws PDFs in up to two worker threads (Piscina), so one person's import or export doesn't hold up everyone else's requests. Workers get and return only data. Permission checks, the database and file storage stay on the web process's main thread. A task running over 60 seconds is stopped.

## 4. Content model

- **Draft:** one shared Yjs document per page, stored in PostgreSQL.
- **Version:** each publish writes an immutable, schema-validated JSON version. Readers, search, export and history use versions, never the draft.
- Publishing first reads the collaboration process's current state. It then checks permission and writes the version, search text, audit and outbox rows in one transaction.
- Content never holds raw HTML. The server validates it against the editor schema and escapes everything it renders. Embeds come from an allow list.
- The editor schema is versioned, and every older version must stay readable.

## 5. Modules

`organization`, `auth`, `sbus`, `groups`, `spaces`, `permissions`, `pages`, `collaboration`, `versions`, `comments`, `files`, `search`, `notifications`, `templates`, `home`, `import-export`, `auditing`.

Flow: `UI -> HTTP boundary -> command/query or workflow -> domain service -> repository -> Drizzle -> PostgreSQL`.

`src/workflows/` is for substantial work across modules: publish-page, move-page, copy-space, move-space, delete-space, deactivate-user.

## 6. Permissions

Access is decided in one place, the `permissions` module. A user can act on a page only when all of these hold:

1. The user is active.
2. The space allows it, through a grant to the user, a group or an SBU they belong to, or personal space ownership.
3. No view restriction on the page or any ancestor excludes the user.
4. For editing, no edit restriction on the page itself excludes the user.

- Grants only add; restrictions only remove. A restriction never gives access beyond the space.
- Organization admins do not get content access automatically. Granting it to themselves is audited.
- SBU and space admins can't open a restricted page, but can remove the restriction. That is audited and notifies the page owner.
- Lists, trees, search, counts, macros, notifications, exports and files all filter by what the reader can view.
- A missing page and a hidden page give the same response.
- Archived spaces are read only.
- Permission codes are `domain.action`. Code never checks role names.

## 7. Rules

1. Every protected request is authorized on the server.
2. Published versions and audit rows are append-only. The exceptions are the audited removal of a sensitive version (5.5), with the file versions only it used, the audited purging of a trashed page with its versions (2.13), and the purging of every page of a permanently deleted space (1.5).
3. Important changes run in one transaction. No network calls inside a transaction.
4. Notifications and email go out only after commit, through a transactional outbox. Access is rechecked at delivery.
5. Retryable critical commands (publish, copy, move, import) take an idempotency key.
6. Contended records use optimistic concurrency (`version`) and return a conflict. Draft text merges through Yjs.
7. Files live outside PostgreSQL and `public/`. Every download is authorized.
8. Links between pages use page IDs. Slugs are for addresses only (2.11).
9. Audit and logs never hold passwords, tokens, secrets or page content.
10. Configuration is read and validated only in `src/config/`.

## 8. Database conventions

- `snake_case` names, UUID primary keys, `TIMESTAMPTZ` for instants.
- `organization_id` on organization-owned tables.
- Constrained strings instead of native enums for lifecycle states.
- Generated, reviewed migrations only. SQL that Drizzle can't express, such as triggers, uses `drizzle-kit generate --custom`. Applied migrations are never edited.

## 9. Errors and logging

Structured errors: `{ "error": { "code", "message", "requestId" } }`. No SQL, stack traces or secrets. Logs are JSON lines with a request ID, separate from audit.

## 10. Testing

- **Unit:** permission rules, slugs, tree moves, schema validation.
- **Integration:** real PostgreSQL, including a permission matrix covering every protected read path.
- **Browser:** main workflows, with two browsers editing one page.
- **Load:** 12 editors on a page and 100 users overall.

### Canonical scenario

An SBU admin creates a space. Two editors write a page together and see each other's initials. One publishes. A reader in the SBU finds it by search and comments; the editor is notified. A child page is restricted, and the reader no longer sees it in the tree, search, macros, notifications or export. An editor loses access mid-edit and is disconnected. The page is verified, its date passes and it shows Needs review. It moves to a space in another SBU and its restrictions stay. The audit log shows each permission change.

## 11. Local setup

Needs Node 26 and Docker. Copy `.env.example` to `.env`, replace each `change_me` (the owner and runtime roles get different passwords), then run `npm ci`, `docker compose up -d --wait`, `npm run db:migrate`, `npm run db:seed` and `npm run dev`. `npm run db:migrate` runs migrations as the owner in `MIGRATION_DATABASE_URL`, then sets up the runtime role in `DATABASE_URL`, which both processes use (`npm run db:roles` does only the second part). Create the first administrator with `npm run admin:create -- --email you@example.com --name "Your Name"` and open the link it prints, on http://127.0.0.1:3100.

Back up the database and files together with `npm run backup -- --to <folder>`, which needs the PostgreSQL 17 client tools. `docs/Backups.md` explains scheduling, checking and restoring.

After upgrading an installation that has content from before Phase 11 or Phase 13, run `npm run search:reindex` once after `npm run db:migrate`, so search finds what is already there and My tasks lists tasks on pages already published. It is safe to run again.
