# Auralith Knowledge Hub

Self-hosted, open source team documentation with Confluence-like features. `README.md` is the architecture contract, `docs/Feature-Walkthrough.md` holds approved features and `docs/Roadmap.md` the phases. Read the relevant parts of all three before working.

## Working protocol
1. Work on the requested phase only. Build nothing from later phases, including placeholder tables.
2. A phase starts with a plan in `docs/Phase-N-*.md` with a decision table (D1, D2...), a recommendation and a reason for each. Wait for owner approval before coding.
3. Inspect existing code, tests and migrations first. Match existing patterns.
4. If a plan conflicts with `README.md` or an approved feature, stop and explain before changing anything.
5. Add unit tests for rules, integration tests on real PostgreSQL, and Playwright tests for workflows.
6. Before declaring done, run lint, typecheck, unit, integration, browser tests, build and `npm audit --omit=dev`. Report real results.
7. Finish with `docs/Phase-N-Completion-Report.md` and stop for owner review.
8. Run tests in PowerShell. Git Bash's lowercase drive path broke Vitest in the previous project.

## Rules
- Authorize every protected request on the server through the `permissions` module. Check permissions, never role names.
- Every new read path (list, search, macro, count, export, notification, file) filters by what the reader can view, and joins the permission matrix test.
- Hidden and missing pages give the same response.
- Organization admins get no automatic content access.
- The collaboration process uses the same permission rules as the web process.
- Readers see published versions, never the draft. Versions and audit rows are append-only (exceptions: 5.5, with the file versions only that version used, purging a trashed page, 2.13, and purging every page of a permanently deleted space, 1.5).
- No raw HTML or scripts in content. Validate content on the server.
- Multi-step changes run in one transaction, with no network calls inside. Notifications and email go through the outbox.
- React components never touch Drizzle. Route handlers stay thin. `process.env` is read only in `src/config/`.
- Generated, reviewed migrations only, using `drizzle-kit generate --custom` for SQL Drizzle can't express. Never edit an applied migration or use schema push.
- Use only free packages with licenses compatible with AGPL-3.0. No paid Tiptap extensions.
- Original design and text. No Atlassian branding, icons or copy.
- Never log or audit passwords, tokens, secrets or page content. Never commit secrets.
- Accepted risks need owner approval before being recorded in `docs/accepted-risks.md`. No `npm audit fix --force`.

## Conventions
Files `kebab-case.ts`, types `PascalCase`, functions `camelCase`, database `snake_case`, permissions `domain.action`, events `domain.event-name`. UUID keys, `TIMESTAMPTZ` instants.

## Commands
```
npm ci
copy .env.example .env        # then replace change_me
docker compose up -d --wait
npm run dev                   # web 3100 and collaboration 3101
npm run lint
npm run typecheck
npm run test:unit
npm run test:integration      # recreates scribehall_test
npm run test:e2e              # stop npm run dev first
npm run build
npm run db:generate
npm run db:migrate
npm run admin:create -- --email you@example.com --name "Your Name"
npm run db:seed               # creates the organization once
npm run search:reindex        # rebuilds search from stored content, safe to repeat
```
To run browser tests against the production build as CI does: `npm run build`, then set `CI=1` and run `npm run test:e2e`.
