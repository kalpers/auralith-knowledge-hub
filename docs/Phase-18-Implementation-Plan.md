# Phase 18: End-to-End and Load Validation Implementation Plan

**Status: approved by the owner, 2026-11-29. C1 and D1 to D20 as recommended.**

## Purpose

Show that v1 works as a whole and at the size it was built for. That means running the canonical scenario (`README.md` 10) from start to finish in real browsers, and testing 12 editors on one page with 100 users overall (4.6, `README.md` 10 "Load"). Earlier phases left these items for Phase 18: the 100-user load test (Phase 5 C1), speed with many spaces and people (Phase 3), the page screen's speed (PERF-001, Phase 16 D22), the comments test setup time and the `next dev` first compile (Phase 17). This phase adds no features.

## Starting state, checked 2026-11-29

- Phase 17 is accepted and committed (`ff0e40a`, CI passed). The only working tree change is the Phase 17 report, and it differs in line endings only. The last migration is `0021_hardening.sql`.
- Tests: 31 unit files, 45 integration files, 14 browser files with 120 tests. CI runs all of them on `ubuntu-latest`, with the browser tests against the production build.
- Live editing at scale: one integration test keeps 12 protocol-level clients identical (13 to 31 ms in Phase 5). No browser test has more than two editors.
- Speed: measured one feature at a time (Phase 11 search, Phase 14 moves, Phase 15 export, Phase 16 page screen, Phase 17 audit). The scripts that built those data sets were deleted after use, so none can be rerun. Two goals were missed: the page screen at 506 ms against 300 ms (PERF-001, accepted for now) and copying a 2,000-page space at 135 s against 60 s (Phase 14 D28).
- The page screen (`src/app/spaces/[spaceId]/pages/[slug]/page.tsx`) runs seven loads one after another: page, requests, watch, files, comments, labels and favorite, and sidebar. Each works out the reader's access again.
- Each process has a database pool of 10 connections (`src/db/index.ts`).
- Rate limits (Phase 17 D11) are in memory, per network address and per person. All traffic from one address is capped at 600 requests a minute and 30 sign-ins in 15 minutes. One machine can't play 100 people unless it shows separate addresses (D4).
- Writes go through Next.js server actions, apart from 10 route handlers (collaboration token, files, imports, exports, audit export and others).
- This machine: Intel i7-8550U, 4 cores and 8 threads, 15.8 GB, Windows 11, PostgreSQL 17 in Docker.

## Conflicts needing a decision

| ID | Conflict | Recommendation | Reason |
|---|---|---|---|
| C1 | 4.6 and `README.md` 10 say "100 users overall" without saying whether that means accounts, people signed in, or people acting at once. | **100 different accounts, all signed in and active at the same time for the whole steady period (D1).** | It's the strictest reading, so it covers the other two. The installation is sized for 10 to 100 users (`README.md` 1). |

## Decisions for the owner

### Load test (4.6)

| ID | Question | Recommendation | Reason |
|---|---|---|---|
| D1 | Shape of the run? | **5 minutes of ramp-up while people sign in one by one, then 20 minutes with all 100 active, then 2 minutes with nobody left editing so drafts settle and the outbox drains.** | A steady period long enough to show memory growth, slow leaks and the hourly-work jobs don't overlap badly. |
| D2 | Tool? | **Our own driver in `tests/load/`, run with `tsx`. It uses Node's `fetch` for screens and route handlers, the existing `@hocuspocus/provider` and `yjs` for live editors, and Playwright for the people who use the screens (D3). No new packages.** | k6, Artillery and similar tools would be new dependencies, and none of them speaks the Yjs protocol. Ours uses the same client code the browser uses, with real collaboration tokens. |
| D3 | Who does what? | **12 live editors on one page: each types a few words every 2 s and moves their cursor. 18 more editors on 6 other pages, 3 to a page. 10 browser users (headless Chromium, one context each) loop through real workflows on the screens: publish while others edit (4.7), comment and reply, mention, search, upload and download a file, share, read notifications. 60 readers over HTTP: page screen 45%, search 15%, space home 10%, home 10%, quick find 5%, notifications 5%, file download 5%, history 5%, waiting 5 to 20 s between steps. In minute 10, a space admin removes one of the 12 editors from the space.** | Covers every kind of load v1 has: live editing, server actions, reads that filter by access, files and the outbox. Writes go through the screens because server actions can't be called reliably without a browser. 10 browsers is what this machine can run beside everything else. |
| D4 | Signing in and network addresses? | **Each person signs in through the real sign-in (Auth.js, argon2), spread over the ramp. The app runs with `TRUSTED_PROXY_HOPS=1`, and each person sends their own `X-Forwarded-For` address from `10.18.0.0/24`, as if they were behind the Phase 19 proxy. Rate limits stay on. A 429 counts as a failure.** | This tests the limits as they will run in production. Turning them off would hide a limit set too tight for normal work. |
| D5 | Data? | **A committed generator, `npm run load:data`. It builds the Phase 11 sized set through the domain services: 100 people, 5 SBUs, 20 groups, 22 spaces (one with 500 pages), 10,000 pages (1,000 restricted), about 3 versions a page, 50,000 comments, 5,000 files, labels, watches and favorites. It goes in its own database `scribehall_load` beside the test database, with its own file folder. When it's done it takes a backup with `npm run backup`. Each load run restores that backup with `backup:restore` into a recreated database.** | The data is reproducible and the same for every run, and it isn't lost again as earlier phases' sets were. Restoring is quicker than rebuilding (search reindexing alone took 573 s in Phase 11), and it exercises 14.4 once more. |
| D6 | Where does it run? | **Against the production build (`next start`) and the collaboration process, on this machine, with the driver on the same machine. The driver's own CPU use is recorded so it can be told apart. Not in CI.** | A full run takes about 30 minutes and needs the whole machine, which CI's shared runners can't give. Sizing production servers is Phase 19's job; this phase shows the design holds at 100 users. |
| D7 | Pass criteria for the steady period? | **(a) Page screen: median 500 ms or less, 95th percentile 1,000 ms or less. Other screens, search and quick find: 95th percentile 1,000 ms or less. Actions (comment, publish, share, upload up to 10 MB): 95th percentile 2,000 ms or less. (b) Live editing: each change reaches all 12 editors in 500 ms or less at the 95th percentile and 2 s at most. At the end all drafts are identical and hold every word each editor sent. (c) The removed editor is disconnected within 1 s, and their next edit is refused. (d) No 5xx, no 429 and no wrong answers. (e) No leaks: restricted page titles carry a marker word, and no reader who can't view them ever receives it, in any response or live message. (f) Every notification is delivered within 60 s after the run. (g) Memory of the web and collaboration processes grows less than 10% over the last 10 minutes.** | Times are what a person notices. 1 s at the 95th percentile is a usual bar for a server-rendered screen. (c) is LIVE-001's review trigger. (e) checks the permission rules under concurrency, which matters more than speed. |
| D8 | What is recorded? | **For each kind of step: count, median, 95th and 99th percentile and maximum. Errors with their codes. Every 5 s, CPU and memory of the web process, the collaboration process, PostgreSQL and the driver, plus database connections in use and waiting (`pg_stat_activity`). Results go to `.local/load/<time>/` as JSON and a short Markdown summary, which the completion report quotes.** | Enough to find a bottleneck without guessing, and to compare runs. `.local/` is already ignored by git. |
| D9 | Beyond 100? | **After the steady period, a 5-minute step to 200 people (24 live editors on two pages) with the same mix. Reported only, with no pass or fail.** | Shows how much headroom there is and what gives way first, which is useful for Phase 19's sizing advice. |
| D10 | If a criterion is missed? | **Fix the cause within the existing rules: query changes, indexes in one generated migration, running loads in parallel, or the pool size (D12). Any change to `README.md`, an approved feature or a Phase 17 limit comes to you first, with the measurements.** | Load testing exists to find these problems. Changes to policy stay with the owner. |

### Speed follow-ups

| ID | Question | Recommendation | Reason |
|---|---|---|---|
| D11 | PERF-001 (page screen at 506 ms)? | **Fix it in this phase. The page screen runs its independent loads at the same time, and works out the reader's access to the space once per request (React `cache` around the access query, which already holds for one request only). Measure again on the D5 data with the D22 method (the 500-page space, production build, median of 7), aiming for 300 ms. If it's still missed, report the numbers and ask whether to keep the risk.** | PERF-001 names Phase 18 as its review. The page screen is the most visited screen in D3. Parallel loads and one access check change no rule, because each load still filters by access. |
| D12 | Database pool size? | **Keep 10 a process unless D8 shows requests waiting for a connection. If they wait, add `DATABASE_POOL_SIZE` in `src/config/` (default set from the measurement, at most 40) and record the measurement.** | D11's parallel loads use more connections at once. A setting is only worth adding if it's needed. |
| D13 | Copying a 2,000-page space (135 s against 60 s)? | **Measure again on the D5 data and report. Also, once in the steady period, an SBU admin accepts a 2,000-page copy, and the report shows what it does to everyone else's times. Don't change the copy in this phase unless it breaks D7; if it does, bring the options to you.** | It's a rare admin action and it doesn't feature in D3. But it runs in one transaction in the accept request (Phase 14), so it holds a connection and locks for over two minutes, and its effect on everyone else should be known. Reworking it would change Phase 14's approved one-transaction design. |

### End to end

| ID | Question | Recommendation | Reason |
|---|---|---|---|
| D14 | Canonical scenario? | **One browser test, `tests/e2e/canonical-scenario.spec.ts`, follows `README.md` 10 in order on the screens, with separate browser contexts for an SBU admin, two editors, a reader in the SBU, an admin of a second SBU and an organization admin. It checks: the two editors see each other's initials; publishing; the reader finds the page by search and comments; the editor gets the notification; once a child page is restricted the reader no longer sees it in the tree, search, the child pages and include macros, notifications or a Markdown and PDF export of the parent's tree; an editor removed mid-edit sees the disconnection and their edit doesn't reach the draft; verification, then the valid-to date passes (the existing `verification-dates.ts` helper, the only step not done on a screen) and Needs review shows; the move to the other SBU's space keeps the restriction, and the reader and the new space's admin still can't open the child; the organization admin's audit log lists each permission change. Runs in CI in both modes.** | The scenario is the contract's own acceptance test. Its pieces are tested apart today, but never together on one page by the same people. |
| D15 | 12 editors in real browsers? | **One browser test with 12 contexts on one page using the real editor. Each sees the other 11 editors' initials at the top of the page and on their cursors, everyone types, all end up identical, and one publishes and sees the warning naming the others (4.7). Runs in CI with a 3-minute budget.** | Phase 5 tested 12 editors at the protocol level only. This covers presence as it's drawn on screen and the browser editor. |
| D16 | Is every approved feature tested? | **A new `docs/Feature-Test-Map.md` lists each approved v1 feature ID (areas 1 to 14) with the unit, integration and browser tests that cover it. A main workflow with no browser test gets one in this phase. Smaller gaps are listed in the map and the report.** | "Full end to end" should show what is proven before the public release in Phase 19, and the map is a contributor document for Phase 19 to build on. |
| D17 | Earlier test follow-ups? | **Comments setup: build its data with the domain helpers, as other specs do, so it's back under 30 s. `next dev` first compile: the browser global setup opens the editor screen once before the tests. The `next dev` compare test that fails at random and the editor's `commands` error: find the cause and fix it, or report what was found. Test code only, unless a cause is a real bug, which then gets fixed and reported.** | All four come from earlier reports. A suite that fails at random hides real failures. |

### General

| ID | Question | Recommendation | Reason |
|---|---|---|---|
| D18 | Commands and guide? | **`npm run load:data` (D5) and `npm run load` (`--users`, `--minutes`, `--no-stress`), plus `docs/Load-Testing.md` on how to run them, the mix, the criteria and how to read the results. Settings are read in `src/config/tooling-env.ts`. The driver refuses to run unless the app address is on loopback and the database name ends in `_load`.** | Phase 19 and contributors can rerun it, and it can't be pointed at a real installation by mistake. |
| D19 | Tables? | **None expected. If D10 or D11 needs an index, one generated, reviewed migration.** | This phase validates; it doesn't add data. |
| D20 | Packages? | **None new.** | Node, Playwright, the Hocuspocus provider and Yjs cover it. |

## Tables

None planned (D19).

## Commands and queries

New: `tests/load/` (data generator, driver, statistics, resource sampling), `tests/e2e/canonical-scenario.spec.ts`, `tests/e2e/twelve-editors.spec.ts`, `docs/Load-Testing.md`, `docs/Feature-Test-Map.md`, two npm scripts. Changed: the page screen and its loads (D11), possibly `src/db/index.ts` and `src/config/` (D12), the comments spec and the browser global setup (D17), `src/config/tooling-env.ts` (load database settings).

## Security rules

- The driver and generator only touch `scribehall_load` and its own file folder, and only on loopback (D18).
- Load accounts get random passwords made for each data build. Neither passwords nor tokens are printed or written to the results.
- Rate limits and every permission check stay on during the run (D4). D7 (e) checks for leaks under concurrency.
- D11 keeps every load's own access filtering. The cached access result lasts for one request and is never shared between people.
- Results hold timings, counts and error codes only, never page content or titles (the marker word is counted, not stored).

## Out of scope

New features, changes to rate limits or other approved values without approval (D10), production Compose, server sizing, an EC2 or RDS load run and TLS (Phase 19), load runs in CI, the space copy speed (D13), Confluence import (Phase 20), and the Later items.

## Tests

- **Unit:** the driver's percentile and summary code, the mix picker, the loopback and `_load` guards, D11's per-request access cache (no sharing across people).
- **Integration:** the page screen's loads return the same as before for every actor in the page matrix after D11. The data generator builds a small set (`--pages 50`) with every kind of content in it.
- **Browser:** the canonical scenario (D14), 12 editors (D15), any gap tests from D16, and the D17 fixes, in both modes.
- **Load:** the full D1 run on the D5 data, with D7 checked, the D13 copy during the steady period, plus the D9 step.

## Validation checklist

- [ ] `npm ci`, lint, typecheck, build, `npm audit --omit=dev`
- [ ] Unit and integration tests, in PowerShell, as the runtime role
- [ ] Browser tests, with `next dev` and against the production build
- [ ] `db:generate` reports no changes
- [ ] `npm run load:data` builds the D5 set and its backup; `npm run load` restores it and completes D1 with every D7 criterion reported as met or missed, with numbers
- [ ] D9 step reported
- [ ] Measured again: D11 (PERF-001) and D13
- [ ] Rules broken on purpose are caught: a restricted title sent to a reader under load (D7 e), a removed editor not disconnected (D7 c), a cached access result shared between people (D11), a canonical-scenario step that leaks the restricted child
- [ ] CI passes after a push, otherwise reported as not run

## Required Phase Completion Report

`docs/Phase-18-Completion-Report.md`, with the same sections as before, the D7 results table, the D9 headroom, the D11 and D13 measurements, what D16 found and whether PERF-001 can be closed.

## Owner decision after the first load runs, 2026-11-30

The first two load runs missed D7 a, c, d and f (see `docs/Phase-18-Completion-Report.md`). The owner chose option A: reduce the database work per screen within the existing rules, then run the load test again.

- **A1.** Screens check the person once per request. The actor a signed-in screen resolves carries a per-request store of read-only checks (the account and page access), which loads without a lock reuse. Server actions, route handlers, the collaboration process and anything that locks still check in their own transaction.
- **A2.** The unread count and the notifications list work out access for the notices' own pages, not for every page in their spaces, through the same `pageAccess` definition. *Tried and undone: with about 500 unread notices' pages a person, tracing each page's ancestors made the count six times slower (62 ms to 400 ms), and every screen pays it. The count works per space, as before.*
- **A3.** Notices are delivered by several workers side by side, and the worker carries on at once while work is waiting, rather than pausing 5 seconds after every 50.
