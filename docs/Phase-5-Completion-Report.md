# Phase 5 Completion Report

**Status: accepted by the owner, 2026-11-25. Committed and pushed to GitHub (`e7fcfe9`).**

## Summary

Several people can edit one page at once, see each other's cursors and initials, and publish, discard or recover the shared draft. People who lose access are disconnected. C1 to C3 and D1 to D29 were built as recommended, apart from the differences below.

## Environment

Node 26.13.0, PostgreSQL 17 (`postgres:17-alpine`), Windows 11. Added `@tiptap/extension-collaboration` and `@tiptap/extension-collaboration-caret` 3.35.0 and `@tiptap/y-tiptap` 3.3.1. `@hocuspocus/provider` 4.9.0 is now a normal dependency. All MIT.

`.env.example` has a new `COLLAB_PUBLIC_URL`, whose default suits local use.

## Policies

- The collaboration process uses `requirePagePermission` with `page.edit`. It has no rules of its own.
- Only the collaboration process writes the Yjs state. Publishing and copying use checked JSON.
- Names, initials and colors come from the session, never from the browser.
- Tokens hold IDs only. Audit holds the page and the draft's generation number.
- Errors that Hocuspocus would print are logged without their text.

## Differences from the plan

- **D23:** a process that loses its lock first tries to take it again for 15 seconds, and stops only if that fails. Exiting at once would drop text during a short database restart. If another process stores meanwhile, the two are merged, not refused.
- **D21:** content over 1 MB doesn't stop editing. The editor says that it can't be published. The 8 MB limit on the Yjs state does stop editing.
- **D25:** `COLLAB_PUBLIC_URL` has no path yet. Phase 19 sets up one host for both.
- Closing the editor stores the draft first, so the page doesn't wrongly say that nothing is unpublished.
- A new `unavailable` error (503) says that live editing can't be reached.
- If nothing distinguishes a lasting refusal from a passing one, the browser tries five times before it stops.

## Bugs found and fixed

- Browser tests started the collaboration process on the normal database. They now use the test database.
- An early version reused a publish request's key after more typing, so publishing again could have done nothing.

## Migrations

`0006_live-editing` adds `discarded_drafts` and three draft columns. `0007_live-access-notices` is custom SQL with 13 triggers. Both were reviewed and applied over Phase 4 data.

## Validation results

| Check | Result |
|---|---|
| `npm ci`, lint, typecheck, build | Pass |
| `npm audit --omit=dev` | 0 vulnerabilities |
| `db:migrate` twice, `db:seed`, `db:generate` | Pass, no changes |
| Permission matrix | All 7 new commands and queries for 13 kinds of actor. Fails if one is added without an entry. `saveDraft` is gone |
| Every page states its access | Pass, by browser test |
| Every table that decides access has a trigger | Pass, by test |
| Rules broken on purpose | 23 breaks. 21 caught at first. One showed a weak test, now fixed and catching it. The other removed a check that the content reader repeats, so it changed nothing |
| Disconnection after an access change | 52 to 64 ms, measured by looking every 50 ms |
| 12 editors typing at once | Identical everywhere in 13 to 31 ms, all on this computer |
| The collaboration process killed during an edit and restarted | Nothing lost that a browser still had |
| No content, title or token in the collaboration process's output | Tested |
| `POSTGRES_PASSWORD` and `APP_SECRET` in any file git would add | Not found |
| CI | Pass on `e7fcfe9`, as reported by the owner. The first run failed on a race in one test, now fixed |

## Tests executed

| Suite | Result |
|---|---|
| Unit | 201 passed |
| Integration | 1525 passed |
| Browser, `next dev` | 38 passed |
| Browser, production build (CI mode) | 38 passed |

Tests ran in PowerShell. The first `next dev` run failed 2 tests on a 5-second wait for sign-in, with a cold cache. Later runs passed.

## Not tested

- Ctrl+C on `npm run dev`. A killed process was tested instead.
- `wss` and HTTPS, a reverse proxy, and browsers other than Chromium.
- Real network loss. The browser test cuts the WebSocket.
- Taking the lock again after losing it. Refusing a second process was tested.
- Offline typing held for longer than a few seconds.

## Files changed

`src/app/`, `src/collaboration-server/`, `src/components/`, `src/config/`, `src/db/`, `src/http/`, `src/infrastructure/`, `src/modules/`, `drizzle/migrations/`, `tests/`, `playwright.config.ts`, `package.json` and the lock file, `.env.example`, `docs/accepted-risks.md` (LIVE-001, DEV-001) and the Phase 5 plan.

## Risks

- A crash loses up to about 5 seconds of text if no browser still has the page open (D5).
- Anyone who can edit could fill a draft or make it invalid. That blocks publishing until it is repaired or discarded. Readers are unaffected.
- A page that was never published and whose draft is full or invalid can't be discarded (C2), only repaired or trashed.
- Request rates aren't limited until Phase 17.

## Remaining issues

- Phase 6 must raise the schema version when it adds to the editor. Phase 8 reuses discarded drafts for 5.3.
- From earlier phases: a production migration runner (Phase 19), a separate database user (Phase 17), HTTPS cookies and a real SMTP server untested, confirm the GitHub repository is private.

## Next-phase readiness

Ready to plan Phase 6 after owner review.
