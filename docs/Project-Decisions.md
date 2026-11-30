# Project Decisions

Decisions made before Phase 0. `README.md` becomes the source of truth once it is drafted and approved.

**Status:** items under "Decided" were answered or accepted by the owner on 2026-11-24. Items under "Assumed" were proposed and not objected to. Items under "Open" still need an answer.

## Decided

| Topic | Decision |
|---|---|
| Product | Open source, self-hosted team documentation with Confluence-like features and workflows. The main goal is a place where users document and share information. |
| Scale | 10 to 100 users. |
| Organization | One organization with separate Strategic Business Units (SBUs). |
| SBUs | Each space belongs to one SBU. People can belong to several. SBU admins manage their own spaces and members. Spaces are private to the SBU by default and can be shared with other SBUs. Search and links never reveal content a user can't see. |
| Organization admins | Do not see every SBU's content automatically. They can grant themselves access, and that is audited. |
| Live editing | Several users can edit one document at once, with markers showing each editor's initials. |
| Editor | The most capable option that is free to use. |
| Sign-in | Username and password now; SSO possible later. |
| Permissions | Similar to Confluence. |
| Access | No guests or anonymous reading of content. |
| Hosting and files | Local now. Installable on AWS, with files in S3. |
| License | AGPL-3.0. |
| Process | Same as `restaurant-operations`: a plan per phase in `docs/`, owner approval, build, completion report, owner review. |

## Assumed

| Topic | Assumption |
|---|---|
| Stack | Next.js modular monolith, TypeScript, Tailwind, PostgreSQL, Drizzle, Zod, Auth.js, Vitest, Playwright, Docker Compose, npm. |
| Editor and live editing | Tiptap free core, Yjs, and a Hocuspocus server as a second Node process. Package licenses are to be checked in the Phase 0 plan. |
| Page storage | Yjs holds the shared draft; publishing writes an immutable JSON version. |
| Accounts | Created or invited by admins; no open sign-up. |
| Permission layers | Global, space, then page restrictions, with groups. View restrictions pass to child pages; edit restrictions don't. The live editing server enforces them and disconnects users who lose access. |
| Files | One storage interface with local disk and S3 implementations. |
| Search | PostgreSQL full-text search of pages and comments first. |
| Design | Original design; no Atlassian branding, icons or text. Light and dark modes. |
| Repository | Private on GitHub until the first release. |

## Open

- Product name: Auralith Knowledge Hub, replacing the working name DocSpace (2026-11-24). A trademark check is needed before release.

Feature scope is settled: all 15 areas of `Feature-Walkthrough.md` were approved on 2026-11-24.
