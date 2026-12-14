# Roadmap

**Status: approved by the owner, 2026-11-24.** Each phase gets its own plan in `docs/`, owner approval, a build, a completion report and an owner review before the next begins.

| Phase | Name | Feature areas |
|---|---|---|
| 0 | Project bootstrap, with both processes running | None |
| 1 | Database foundation: conventions, minimal organization table, transactions, errors, outbox, idempotency, audit table, seeds | 13.7 (table) |
| 2 | Organization, accounts and sign-in: first admin, invitations, passwords, two-step, SMTP, organization permissions | 13.1 to 13.6 (SBU admin invitations in Phase 3) |
| 3 | SBUs, groups, spaces and the permission engine | 1.1 to 1.4, 1.7, 1.9, 10.1 to 10.3, 10.8, 13.3 (SBU admin invitations) |
| 4 | Pages and tree: titles, slugs, trash, page restrictions, moves and copies in a space, basic editor and publishing | 2.1 to 2.3, 2.5 to 2.7, 2.11 to 2.13, 10.4 to 10.7 |
| 5 | Live editing | 4 |
| 6 | Full editor | 3 (media in Phase 7) |
| 7 | Files and storage: disk and S3 adapters, media in pages | 7, 3.5 |
| 8 | Versions | 5 |
| 9 | Notifications, sharing and watching | 9 |
| 10 | Comments | 6 |
| 11 | Search, labels, favorites and recent | 8 |
| 12 | Templates and macros | 11 |
| 13 | Verification, tasks, home and profiles | 2.9, 2.14, 3.4 (My tasks), 12 |
| 14 | Moving, copying, archiving and deleting across spaces and SBUs | 1.5, 1.6, 1.8, 1.10, 1.11, 2.4, 2.10 |
| 15 | Import and export | 14.1, 14.2 |
| 16 | Look and feel, accessibility, light and dark modes | Project decisions |
| 17 | Hardening: audit viewer, retention, rate limits, security headers, backups | 13.7, 14.4 |
| 18 | Full end-to-end and load validation | 4.6, canonical scenario |
| 19 | Installation and release: production Compose, AWS (EC2, RDS, S3) guide, contributor docs, public repository | v1 release |
| 20 | Confluence import | 14.3 |
| 21 | Drawn diagrams: the drawing block, basic, flowchart, mind map and generic IT shapes | 3.12 |
| 22 | Cloud service libraries and icon packs | 3.12 |

Phases 21 and 22 were added by the owner on 2026-12-13 and are built before Phase 19, so v1 is released with them.

Folders (2.8) and the other Later items in `Feature-Walkthrough.md`, including SSO, public API and webhooks, blog posts and AI features, have no fixed order.

## Why this order

- The permission engine comes before any content, because every later feature filters through it.
- Live editing comes before the full editor, so every editor feature is built and tested for several editors.
- Notifications come before comments, because comments, requests and reminders all use them. Until Phase 9 delivers notifications, Phase 4 shows access requests and restriction notices in the app.
- Moves between SBUs wait until versions, files, comments and labels exist, because they must carry them all.
