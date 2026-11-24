# Phase 1: Database Foundation Implementation Plan

**Status: approved by the owner, 2026-11-24 (C1 to C3 and D1 to D15 as recommended).**

## Purpose

Build the shared database pieces every later phase uses: conventions, transactions, errors, logging, outbox, idempotency, the audit table (13.7, table only) and seeds. No screens and no product features.

## Starting state, checked 2026-11-24

- The working tree is clean. There are no tables, and the migration journal is empty.
- PostgreSQL is healthy. `npm audit --omit=dev` reports 0 vulnerabilities; the full audit reports the 4 moderate development findings proposed as DEV-001.
- The database user `scribehall_app` is a PostgreSQL superuser (see D5).
- Test tooling recreates the test database but doesn't run migrations.
- `process.env` is read only in `src/config/`.
- Drizzle's query errors contain the SQL and its parameters in the message (see D11).

## Conflicts needing a decision

| ID | Conflict | Recommendation | Reason |
|---|---|---|---|
| C1 | `README.md` 8 requires `organization_id` on organization-owned tables, and Phase 1 includes seeds, but the roadmap puts Organization in Phase 2. | **Create a minimal `organizations` table in Phase 1** and note it in the roadmap. Settings wait for Phase 2. | Audit, outbox and idempotency rows need a real organization to refer to. The alternative is columns without a foreign key, repaired in Phase 2. |
| C2 | `README.md` 8 allows generated migrations only, but Drizzle can't generate triggers, which D5 needs. | **Allow `drizzle-kit generate --custom` for SQL Drizzle can't express**, reviewed like any other, and clarify this in `README.md` and `CLAUDE.md`. | It stays in the same journal and order. Without it, append-only is enforced only by code. |
| C3 | The audit log is append-only (13.7), but Phase 17 lists "retention". | **No deletion path now.** Phase 17 must ask before adding one. | `README.md` 7.2 allows only one exception, the removal of a sensitive version (5.5), and it doesn't cover audit rows. |

## Decisions for the owner

| ID | Question | Recommendation | Reason |
|---|---|---|---|
| D1 | Where does code go? | **`src/modules/organization`, `src/modules/auditing`, and `src/infrastructure/` for transactions, outbox, idempotency, errors and logging.** Table definitions in `src/db/schema/`, one file each. | Outbox and idempotency aren't in the `README.md` module list. They are plumbing without business rules. |
| D2 | UUID version? | **Version 4, from `gen_random_uuid()`.** | Built into PostgreSQL 17. Version 7 is not, and its benefit is small at 100 users. |
| D3 | One organization per installation? | **Enforced by a unique constraint on a fixed value.** | Application checks alone can race. |
| D4 | How do transactions work? | **`withTransaction` passes a transaction object, and the audit, outbox and idempotency functions accept nothing else.** Read committed, with up to 3 attempts in total on serialization failures and deadlocks. Nested calls are refused at run time. | The type system then stops an audit or outbox write outside a transaction. Retrying is safe because no network calls are allowed inside. |
| D5 | How is the audit table append-only? | **Triggers refuse `UPDATE`, `DELETE` and `TRUNCATE`.** A separate, less privileged database user is decided in Phase 17. | Triggers stop mistakes in any code path. They don't stop the current user, a superuser, from disabling them deliberately. |
| D6 | What can an audit row hold? | **IDs and a small detail object validated by a schema per event**, refusing unknown fields. No names, titles or page content. | 13.7 hides restricted titles, and 13.6 allows anonymizing a person. Names and titles are looked up when the log is viewed. |
| D7 | User and SBU columns before those tables exist? | **Add `actor_user_id` now without a foreign key; Phase 2 adds the key.** Phase 3 adds `sbu_id`. No events belong to an SBU before then. | Audit and idempotency rows need an actor from the start. Only system rows can exist before Phase 2, so adding the key is safe. |
| D8 | How does the outbox deliver? | **Claim rows with `FOR UPDATE SKIP LOCKED` and a 5-minute lease, commit, deliver outside any transaction, then record the result** only if the lease still matches. At least once and unordered, so handlers must tolerate repeats by event ID. 8 attempts with increasing delay, then kept as `failed`. | Keeps network calls out of transactions and recovers from a crash mid-delivery. |
| D9 | Where does the outbox worker run? | **Build and test the dispatcher now; start it in Phase 2** with the first handler. The Phase 2 plan picks the process, with the web process preferred. | Nothing is sent in Phase 1. A worker bug in the collaboration process could disconnect editors. Next.js startup code also needs an exception to the `process.env` rule, best decided with a real need. |
| D10 | How do idempotency keys work? | **Unique per organization, actor, operation and key, claimed in the command's own transaction.** A repeat with the same input returns the stored result; with different input it is a conflict. Results hold IDs only. The input is stored as a SHA-256 hash. Keys expire after 24 hours. Permission is checked again before a stored result is returned. | A failed command rolls back its claim and can be retried. A simultaneous repeat waits, then gets the same result. |
| D11 | What may be logged? | **Allow-listed fields only. For errors: type, code, request ID, PostgreSQL error code, constraint name and stack frames. Never a message, SQL, parameters or PostgreSQL detail text.** | Database error messages contain row values, and stack traces begin with the message. |
| D12 | Error format? | **Exactly the `README.md` 9 format.** Codes: `validation_failed`, `unauthenticated`, `forbidden`, `not_found`, `conflict`, `internal_error`. The server makes the request ID and ignores any sent by the client. Hidden and missing pages both use `not_found`. | Unknown errors become a generic `internal_error`. Accepting a client's ID would let it forge log entries. The health response keeps its current format. |
| D13 | What is seeded? | **`npm run db:seed` creates the one organization, named "My organization", with an audit row.** Running it again changes nothing. | Phase 2's first-administrator command (13.1) needs it. No demonstration data. |
| D14 | Retention? | **Functions that delete delivered outbox rows after 30 days and expired idempotency keys**, scheduled with the worker in Phase 2. Failed outbox rows are kept. | Neither table is a permanent record; audit is. |
| D15 | New packages? | **None.** | Drizzle, postgres.js, Zod and Node cover everything. |

## Tables

All have a UUID primary key. Instants are `TIMESTAMPTZ`, and states are text with check constraints.

| Table | Columns besides `id` |
|---|---|
| `organizations` | `singleton` (always true, unique), `name`, `version`, `created_at`, `updated_at` |
| `audit_events` | `organization_id`, `event`, `actor_type` (`system`, `user`), `actor_user_id`, `target_type`, `target_id`, `details`, `request_id`, `occurred_at` |
| `outbox_events` | `organization_id`, `event`, `payload`, `status` (`pending`, `processing`, `delivered`, `failed`), `attempts`, `available_at`, `lease_token`, `lease_expires_at`, `last_error_code`, `created_at`, `delivered_at` |
| `idempotency_keys` | `organization_id`, `actor_user_id`, `operation`, `key`, `request_hash`, `result`, `created_at`, `expires_at` |

- Check constraints: an audit actor ID is present exactly when the type is `user`; an outbox lease is present exactly when `processing`; `delivered_at` is present exactly when `delivered`.
- Indexes: audit by organization and time, and by target; outbox by status and due time; idempotency by expiry, plus the unique key in D10.
- Outbox payloads hold IDs only, validated per event. They never hold tokens or page content, so Phase 2's email handlers must create any one-time link at delivery.

## In scope

1. The four tables and their migrations, including the append-only triggers.
2. Transactions, and an optimistic concurrency helper that returns a conflict when `version` has changed.
3. Errors, request IDs and the JSON logger. The collaboration process uses the same logger.
4. Audit writer, outbox writer and dispatcher, idempotency, and the cleanup functions.
5. `db:seed`.
6. Test tooling that applies migrations after recreating the test database, for both integration and browser tests.
7. ESLint rules: `process.env` only in `src/config/`, and no Drizzle or `src/db` imports in React components.
8. CI steps: migrations match the schema (`db:generate` produces no change), and migrate and seed run on the application database.
9. Update `README.md`, `CLAUDE.md` and the roadmap as approved in C1 and C2.

## Out of scope

Users, sign-in, permissions, organization settings, SBUs, the audit viewer, email, notification handlers, a running worker, `LISTEN/NOTIFY`, rate limits, a production migration runner (Phase 19) and any screen. No protected read path is added, so the permission matrix doesn't start yet.

## Tests

**Unit**
- Error mapping, including that an unknown error reveals nothing.
- Logger output for a Drizzle error holding a secret in its message, SQL, parameters, detail and cause.
- Audit and outbox schemas refuse unknown events and fields.
- Request hash is the same for the same input in a different key order.
- Retry delay.

**Integration (PostgreSQL)**
- Migrations apply to an empty database, and applying them again changes nothing.
- Constraints: second organization, invalid states, mismatched actor and lease columns.
- Audit rows refuse update, delete and truncate.
- A failure rolls back the change, audit row, outbox row and idempotency claim together.
- A deadlock is retried; other errors are not; nested transactions are refused.
- Optimistic concurrency: one of two simultaneous updates gets a conflict.
- Outbox: two dispatchers never hold the same live lease; an expired lease is taken over, and the old holder can't record a result; retries, final failure, and delivery only after commit.
- Idempotency: simultaneous repeats run once; different input conflicts; different actors don't share keys; an expired key can be reused.
- Seeding twice, and twice at once, leaves one organization and one audit row.

**Browser**
- The existing start page tests pass against the migrated test database. There is no new workflow to test.

## Validation checklist

- [ ] `npm ci`, lint, typecheck
- [ ] Unit and integration tests, in PowerShell
- [ ] Browser tests, with `next dev` and against the production build
- [ ] Build and `npm audit --omit=dev`
- [ ] `db:migrate` and `db:seed`, each twice, on the development database
- [ ] `db:generate` reports no changes
- [ ] Each migration's SQL reviewed
- [ ] No secret in the repository
- [ ] CI passes after the owner pushes, otherwise reported as not run

## Carried over from Phase 0

| Item | Needed for Phase 1? |
|---|---|
| Phase 0 report still says "awaiting owner review" | Yes, confirm it is accepted |
| DEV-001, proposed accepted risk | Please decide. Recommendation: accept |
| Confirm that the GitHub repository is private | No. It couldn't be checked here because the GitHub CLI isn't installed |
| Ctrl+C on `npm run dev` untested | No |

## Required Phase Completion Report

`docs/Phase-1-Completion-Report.md`, with the same sections as Phase 0.
