# Phase 18 Completion Report

**Status: approved by the owner, 2026-11-30. Committed in `021a6a7` and `679781d`; GitHub Actions passed.** Option A was built as chosen, except A2, which was tried and undone (see Differences). Speed criteria D7 a, c and d are still missed on this machine; see Decisions for the owner.

## Summary

- **End to end.** The canonical scenario of `README.md` 10 runs from start to finish in real browsers. 12 people edit one page in real browsers (4.6). `docs/Feature-Test-Map.md` maps every approved v1 feature to its tests.
- **Load test.** It plays 100 people at once (`npm run load`) on a reproducible set of 10,020 pages, kept as a backup (`npm run load:data`).
- **Page screen.** On its own it takes **189 ms**, down from 687 ms, so PERF-001's goal of 300 ms is met.
- **Under load, what held:** with 100 people, the permission rules held with no leaks, live editing stayed fast, no draft lost a word, and notifications were delivered within 6 s.
- **Under load, what didn't:** page screens took 1.2 s at the median and 4.3 s at the 95th percentile, and actions up to 15 s. PostgreSQL used all the CPU the driver left on this 4-core laptop.

## Environment

Node 26.13.0, PostgreSQL 17 (`postgres:17-alpine` in Docker), Windows 11, Chromium. Intel i7-8550U, 4 cores and 8 threads, 15.8 GB. The load driver, its ten headless browsers, both app processes and PostgreSQL all run on this one machine (D6). No new packages.

## Policies

- **Load data (D5).** `npm run load:data` builds the set through the domain commands into `scribehall_load_test`:
  - 200 people plus a "keeper", 5 SBUs, 20 groups and 22 spaces.
  - 10,020 pages with 30,067 versions.
  - 500 pages restricted to a group and their owner, plus 500 "sealed" pages only the keeper may view.
  - 50,000 comments and 5,000 files.
  - Labels, watches and favorites, and a waiting copy request.

  It ends with `npm run backup`. It took 3 h 44 min, 2 h 28 min of which was delivering 80,076 queued notices with the old, slower page check. The tools refuse any database not on loopback and named `…_load…_test`, and any app address not on loopback.
- **Load run (D1 to D4, D8, D9).** Each run restores the backup into a fresh database, starts `next start` and the collaboration process with rate limits on and `TRUSTED_PROXY_HOPS=1`, and plays the D3 mix:
  - Ramp 5 minutes, steady 20 minutes, step beyond to 200 people for 5 minutes, then settle 2 minutes.
  - Every person signs in through Auth.js from their own `X-Forwarded-For` address.
  - Live editors use the real token and Hocuspocus protocol; browser people use the screens; readers fetch screens over HTTP.
  - Sealed pages carry the word `quillfeather`. Every response, notification and live message is checked for it.

  Results go to `.local/load/results/<time>/`. The guide is `docs/Load-Testing.md`.
- **Canonical scenario (D14).** `canonical-scenario.spec.ts` follows `README.md` 10 on the screens, with seven people in two SBUs. Only the passing of the valid-to date uses a helper. Moving the page out takes delete in the source space, so the SBU admin gives the editor Delete first: she can't move it herself, because she can't view the restricted child (2.10, MOVE-001).
- **12 editors in browsers (D15).** `twelve-editors.spec.ts`: each of 12 people sees the other 11 at the top of the page and on their cursors. They type into their own lines at once and end with identical text, and one publishes past the warning.
- **Page screen (D11).**
  - Its six loads run side by side.
  - The sidebar reuses the tree the page's own load worked out.
  - The top bar's counts start loading at the beginning of the page screen, side by side.
  - The breadcrumb check works out access only in the spaces involved (`pageFilterIn`).
- **Single-page access (D10).** `pageAccess` takes a third scope, `{ pageId }`. For one page it reads only the restrictions on the page and the pages above it, and the person's rights in that page's space. It is still the only definition of page access, with the same result for the page. `getPagePermissions`, which every protected page read uses, now costs 1.1 ms of database time instead of 6.0 ms.
- **One check per screen request (A1).**
  - The actor `requirePageAccount` gives a screen carries a `ReadChecks` store. Checks made without a lock (the person, and a page's access) are made once per request and reused by the screen's other loads.
  - Anything with a lock, and every server action, route handler and the collaboration process, still checks in its own transaction: they use `getCurrentActor`, which has no store.
  - Entries are keyed by person and session, so an actor copied for someone else (as `copy-space` does) never gets the first person's answer.
  - A failed load isn't kept. A page found hidden stays hidden for the rest of that request.
- **Notice delivery (A3).** Notices and file events are delivered by four claims side by side, which skip each other's rows, and the worker carries on at once while work is waiting. Email stays one at a time. Announcing a page's publish takes a transaction-scoped advisory lock on the page, so publishes of one page still group into one notice (9.5).

## Differences from the plan

- **A2 was tried and undone.** Working out a notification's access for its own pages, rather than per space, made the unread count six times slower: 62 ms to 400 ms for people with about 500 unread notices' pages. The count is in every screen's top bar. It works per space, as before. The plan's decision section records this.
- **The load database is named `scribehall_load_test`, not `…_load`** (D18), so it passes the existing test database guard as well as the new one.
- **200 people are built, not 100**, so the step beyond (D9) has 100 people of its own: 24 editors on two more pages and 76 readers.
- **The editor is removed by the domain command, not on the screens** (D3), so the disconnection is timed from the moment the change is committed.
- **Restoring a backup now runs `ANALYZE`** (Phase 17 code). `pg_restore` leaves no planner statistics. `docs/Backups.md` says so.
- **Yjs is a server external package** (`next.config.ts`). The web process had loaded two copies, one for server components and one for rendering, which printed a warning on every start and can break Yjs's type checks. The warning is gone.
- **The editor's `commands` error (Phases 11 to 17) is fixed.** The comment box cleared its editor after sending even when a reply box had closed meanwhile, and Tiptap throws on a destroyed editor. The toolbar's dialog had the same risk. Both now check `isDestroyed`.
- **D17:**
  - The comments setup creates its people directly (`tests/helpers/e2e-people.ts`).
  - Under `next dev`, a global setup opens the editor once (`tests/helpers/e2e-warm-up.ts`).
  - **The compare test that failed at random, found:** it, and two inline comment tests under `next dev`, acted on server-drawn controls before React had hydrated them, so the key press or selection did nothing. `tests/helpers/hydrated.ts` waits until React has taken over the element, or the nearest one around it that React draws. It is used before the compare keys and inside the comments spec's `select`.
  - `moves.spec.ts`'s setup, five invitations through the screens, ran out of its 30 s budget once and was given 90 s.
- **D16 added one browser test**, for home's drafts, watched updates, recent and favorites (12.1).
- **New helpers outside the plan's list:**
  - `tests/helpers/many-editors.ts`, `e2e-people.ts`, `e2e-warm-up.ts` and `hydrated.ts`.
  - `tests/load/measure-page.ts` (D11) and `tests/load/measure-copy.ts` (D13).
  - `viewRule` in `tests/load/load-data.ts`, which an integration test checks against the permission engine for every person and page.
  - `src/modules/permissions/read-checks.ts` (A1).
- **`tests/load/**/*.test.ts` joined the unit project** in `vitest.config.mts`.

## Incidents

- The first HTTP sign-ins were refused because the driver looked for Auth.js's default cookie name; the session cookie is `scribehall.session`.
- The process sampler first recorded nothing: PowerShell's `-Command` appends extra arguments to the script text instead of passing them as `$args`.
- The data generator sealed every leaf of a small space that had no sealed pages planned, because `slice(-0)` returns the whole array. Fixed. The full set is unaffected: it has exactly 500 sealed pages, as planned. The small trial set has 33.
- **That fix failed the generator test in GitHub Actions**: with 50 pages, the spaces chosen for sealed pages had no third level, so none were sealed (3 view restrictions instead of at least 4). My last full local run had been before the fix. Sealed pages are now chosen from pages with nothing below them, which in a full-size space are exactly the third-level pages, in the same order, so the full set is unchanged. The test passes locally (3 of 3).
- Browser tests run while the data build loaded PostgreSQL to 350% timed out in their setup. They passed once it finished.
- My first version of the A1 integration test expected two things the design doesn't do (see Policies) and was corrected. The rejected-load case moved to a unit test.
- After the breaks on purpose, the production build held a broken copy of the code. It was rebuilt from the restored files, and `git diff` shows only the intended changes.
- Temporary measurement scripts in `.local/` were deleted after use. `.local/` is ignored by git.

## Migrations

None. No schema file changed.

## Validation results

| Check | Result |
|---|---|
| Lint, typecheck, build | Pass |
| `npm audit --omit=dev` | 0 vulnerabilities |
| `npm ci` | Not run locally |
| Unit tests | 34 files, 941 pass, including the new load and `ReadChecks` tests |
| Integration tests, full, PowerShell, runtime role | 47 files, 4,776 pass, 1 skipped (as before) |
| Browser tests, production build (`CI=1`) | 131 pass. After the hydration fix, the two changed files again: 16 pass |
| Browser tests, `next dev` | 131 pass |
| Rules broken on purpose | All 5 caught, see below |
| CI | GitHub Actions passed on `679781d` |

**Rules broken on purpose, all caught:**
- The single-page scope ignoring the pages above: caught by `page-access.test.ts`.
- `ReadChecks` keyed without the person: caught by `read-checks.test.ts`, as one person's answer given to another.
- View restrictions hiding nothing: in a short load run, 65 responses carried a sealed page's word (D7 e).
- The collaboration process not closing a removed editor: "not disconnected" (D7 c).
- The child pages macro showing hidden pages: canonical scenario step 4.

### Page screen (D11, PERF-001), production build, one person, median of 7

A page two levels down in a 500-page space:

| | Before | After |
|---|---|---|
| Page screen | 687 ms, 163 KB | **189 ms**, 163 KB |
| Space home | 358 ms | 197 ms |
| The page's own load | 226 ms | 101 ms |

### Copying the 2,000-page space (D13)

147 s alone (135 s in Phase 14, goal 60 s). Under load it didn't finish within the driver's 10-minute wait in any run.

### Load runs (D7), steady period, 100 people

Run 2 was before option A; run 7 is the final code. Runs 3 to 6 were diagnostic.

| | Criterion | Target | Run 2 | Run 7 (final) | Met |
|---|---|---|---|---|---|
| a | Page screen median / 95th | 500 / 1,000 ms | 3,302 / 6,704 ms | 1,228 / 4,320 ms | No |
| a | Other screens, 95th | 1,000 ms | 1,786 to 7,994 ms | 1,262 to 5,452 ms | No |
| a | Actions, 95th | 2,000 ms | 1,356 to 20,895 ms | 940 to 14,635 ms | No |
| b | A change reaches all 12 editors, 95th / slowest | 500 / 2,000 ms | 87 / 1,190 ms | 76 / 1,285 ms | **Yes** |
| b | Drafts identical, every word kept | all 9 pages | yes | yes | **Yes** |
| c | Removed editor disconnected | 1,000 ms | 1,327 ms | 1,500 ms | No |
| c | Their next edit refused | refused | refused | refused | **Yes** |
| d | Failed steps | 0 | 3 timeouts | 2 timeouts (the copy, one publish) | No |
| e | Hidden content received | 0 | 0 | 0 | **Yes** |
| f | Notifications delivered after the run | 60 s | 193 s | **6 s** | **Yes** |
| g | Memory growth, last 10 steady minutes | < 10% | web 9.8%, collab 4.5% | web −0.5%, collab 2.7% | **Yes** |

No request was refused for too many requests, and no page a person may view failed to open. Run 7 served 2,262 page screens in the steady period, against 2,085 in run 2.

**Resources in run 7's steady period:**
- PostgreSQL up to 7.7 cores.
- The web process up to 0.97 cores (its one thread), 550 MB.
- The collaboration process 0.17 cores, 232 MB.
- The driver and its browsers up to 3.6 cores, 4 GB.

**During the copy (D13):** page screens at the 95th percentile took 5.1 s, against 3.3 s at other times.

**The step beyond (D9), 200 people:**
- Page screens: a median of 8.1 s.
- Sign-ins: 2.3 s.
- Live editing: 62 ms median and 156 ms at the 95th percentile on the busy page.

The database gives way first; live editing barely uses it.

## Findings

1. **PostgreSQL is the limit, and on this laptop it shares the CPU with the driver.** The driver and its browsers took about 40% of the machine. These results are a lower bound on a real installation, not a measurement of one.
2. **The remaining database work per screen** is mostly the unread count (per space, about 60 ms of database time each screen), search, and each load's own page access check.
3. **A space copy holds one connection and the space's locks for minutes**, and under load it never finished in 10 minutes.
4. **Disconnection under saturation reached 1.0 to 1.5 s** across the runs. That passes LIVE-001's review trigger ("a delay found to be longer than a second"). On an idle machine it is 52 to 64 ms (Phase 5).
5. **Restores had no planner statistics** (fixed).
6. **Notice delivery was the slowest background work** (0.9 s a notice in the data build). With the single-page check and four workers, the run's backlog now clears in 6 s.

## Decisions for the owner

| Item | Recommendation | Reason |
|---|---|---|
| D7 a, c, d not met on this machine | **Measure again on separate machines in Phase 19 (option B):** the app and PostgreSQL on EC2 and RDS, the driver elsewhere. Record the gap until then. | What's left is mostly CPU contention on one laptop. A verdict needs a server that doesn't also host 10 browsers |
| PERF-001 | **Close it.** 189 ms against 300 ms | Its goal is met |
| LIVE-001 | **Keep it, and review it with the Phase 19 measurement.** | The trigger was reached only with the machine saturated |
| D13, space copy under load | **Approved by the owner, 2026-11-30: make it a background job in batches, like space deletion (Phase 14 D4).** To be planned with its own decision table before it is built | A two-minute transaction holding a space's locks doesn't finish under load. It changes Phase 14's approved one-transaction design |

## Remaining

- `CLAUDE.md`'s command list could add `npm run load:data` and `npm run load`. Left for the owner to edit.

## Files changed

- **New:**
  - `src/modules/permissions/read-checks.ts` and its test.
  - `tests/load/`: `load-plan.ts` and its test, `load-data.ts`, `make-data.ts`, `run-load.ts`, `http-person.ts`, `live-editor.ts`, `browser-person.ts`, `resources.ts`, `stats.ts` and its test, `measure-page.ts`, `measure-copy.ts`.
  - `tests/e2e/canonical-scenario.spec.ts` and `twelve-editors.spec.ts`.
  - `tests/helpers/many-editors.ts`, `e2e-people.ts`, `e2e-warm-up.ts` and `hydrated.ts`.
  - `tests/integration/load/load-data.test.ts` and `tests/integration/permissions/read-checks.test.ts`.
  - `docs/Load-Testing.md`, `docs/Feature-Test-Map.md`, and this report and the Phase 18 plan.
- **Changed:**
  - `src/modules/permissions/page-access.ts` (page scope, read checks) and `authorize.ts` (read checks).
  - `src/modules/pages/pages.ts` (breadcrumb scope) and `space-sidebar.ts` (tree passed in).
  - `src/modules/notifications/announce.ts` (per-page lock).
  - `src/http/current-actor.ts`, `page-data.ts`, `shell.ts` and `unread.ts`.
  - `src/app/spaces/[spaceId]/pages/[slug]/page.tsx`.
  - `src/components/comment-editor.tsx` and `src/components/editor/toolbar.tsx`.
  - `src/infrastructure/backup/backup.ts` (`ANALYZE`) and `src/infrastructure/outbox/worker.ts` (four workers).
  - `src/config/tooling-env.ts` (load settings and guards) and `next.config.ts` (Yjs).
  - `package.json` (two scripts), `vitest.config.mts`, `playwright.config.ts` (global setup) and `docs/Backups.md`.
  - `tests/e2e/comments.spec.ts`, `home.spec.ts`, `moves.spec.ts` and `versions.spec.ts`.
