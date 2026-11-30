# Phase 0: Project Bootstrap Implementation Plan

**Status: approved by the owner, 2026-11-24.**

## Purpose

Create a clean, testable foundation that runs the web and collaboration processes, with no product features. Read `README.md`, `CLAUDE.md` and this plan first.

## Decisions for the owner

| ID | Question | Recommendation | Reason |
|---|---|---|---|
| D1 | Product name? | **Auralith Knowledge Hub**, set in one configuration value (`src/config/product.ts`). | Chosen by the owner's request on 2026-11-24, replacing the working name DocSpace. Do a trademark check before release. |
| D2 | Runtime? | **Node 26**, pinned in `.nvmrc`. | Matches `restaurant-operations`; installed here as 26.13.0. |
| D3 | One package or a workspace? | **One npm package, two entry points.** | Both processes share the same modules and permission rules. |
| D4 | Local ports? | Web **3100**, collaboration **3101**, PostgreSQL **5433**, all on loopback. | `restaurant-operations` uses 5432 and Next.js defaults to 3000, so both projects can run together. |
| D5 | Install editor packages now? | **Only Yjs and Hocuspocus**, to prove the second process. Tiptap waits for Phase 4. | Phase 0 installs only what it uses. |
| D6 | S3 test container? | **Decide in the Phase 7 plan.** | Nothing needs it until then. |
| D7 | Git? | **Initialize a local repository with an AGPL-3.0 `LICENSE`.** Creating the private GitHub repository is a separate step needing owner approval. | CI can't run until the remote exists. |

## License and version check

Read from the npm registry on 2026-11-24. All are free, under permissive licenses that can be used in an AGPL-3.0 project. Recheck when installing.

| Package | Version | License |
|---|---|---|
| `@tiptap/core`, `react`, `starter-kit`, `extension-collaboration`, `extension-collaboration-caret`, `extension-table`, `extension-mention` | 3.35.0 | MIT |
| `@tiptap/y-tiptap` | 3.3.1 | MIT |
| `@hocuspocus/server`, `@hocuspocus/provider` | 4.9.0 | MIT |
| `yjs` | 13.6.33 | MIT |
| `mermaid` | 12.3.0 | MIT |
| `lowlight` | 3.3.0 | MIT |
| `next` | 16.4.6 | MIT |
| `drizzle-orm` | 0.45.4 | Apache-2.0 |
| `next-auth` | 4.24.15 | ISC |

Yjs must stay on version 13, which Tiptap and Hocuspocus require. `next-auth` 4.24.15 declares a `nodemailer` ^7.0.7 peer, which `restaurant-operations` overrides; Phase 2 decides here.

## In scope

1. Next.js, React, TypeScript, Tailwind, ESLint, `src/` and the `@/` alias. Replace the stub `package.json`.
2. Exact dependency versions, `package-lock.json`, `.nvmrc`, `engines`.
3. `docker-compose.yml`: PostgreSQL 17 with a health check and a named volume.
4. `src/config/`: Zod-validated environment, `.env.example`, ignored `.env`.
5. `src/db/` and `drizzle.config.ts`. No tables.
6. Collaboration process in `src/collaboration-server/`. In development and test it accepts one fixed test document in memory, only on loopback. In production it refuses every document until Phase 5.
7. Health endpoints for both processes, exposing no internal details.
8. A plain start page showing the product name and health.
9. Vitest (unit, integration) and Playwright.
10. GitHub Actions workflow.
11. `LICENSE`, `.gitignore`, `.claude/commands/phase.md`, `docs/accepted-risks.md` (empty register).

## Out of scope

Sign-in, tables, permissions, pages, editor, files, AWS, and empty placeholder folders.

## Scripts

`dev` (both processes), `dev:web`, `dev:collab`, `build`, `start:web`, `start:collab`, `lint`, `typecheck`, `test`, `test:unit`, `test:integration`, `test:e2e`, `db:generate`, `db:migrate`.

## Tests

- **Unit:** configuration accepts valid values and refuses missing or malformed ones.
- **Integration:** `SELECT 1` through the database layer; two Yjs clients exchange an edit through the collaboration process; an unknown document is refused; production mode refuses every document.
- **Browser:** the start page shows the product name and both processes healthy.

Integration tests use `TEST_DATABASE_URL`, an isolated `scribehall_test` database. Test tooling refuses a database that isn't on loopback or whose name doesn't end in `_test`.

## Validation checklist

- [ ] `npm ci` from a clean checkout
- [ ] Compose reports PostgreSQL healthy, and data survives `docker compose down`
- [ ] `npm run dev` starts both processes, and stopping it stops both
- [ ] Lint, typecheck, unit, integration, browser tests and build pass
- [ ] `npm audit --omit=dev` is clean
- [ ] No secret is in the repository
- [ ] CI passes once a remote exists, otherwise reported as not run

## Required Phase Completion Report

`docs/Phase-0-Completion-Report.md`: Summary, Environment, Policies, Architectural decisions, Migrations, Validation results, Tests executed, Files changed, Risks, Remaining issues, Next-phase readiness.
