# Load Testing

How to check that Auralith Knowledge Hub holds 100 people at once, with 12 of them editing one page (4.6). The test was set up in Phase 18 (`docs/Phase-18-Implementation-Plan.md`, D1 to D9). It runs by hand on a developer's machine, not in CI.

## What it needs

- Everything in `README.md` 11, with PostgreSQL running (`docker compose up -d --wait`).
- The PostgreSQL 17 client tools, as for backups (`docs/Backups.md`). The data is kept as a backup and restored before each run.
- Nothing on ports 3100 and 3101. Stop `npm run dev` first.
- About 6 GB of free memory and 4 or more cores. The driver, ten headless browsers, the app and PostgreSQL all run on the same machine.

The tools only work on this machine's loopback address, and only on a database named `…_load_test` beside the test database. They can't touch a real installation or the shared test database.

## 1. Build the data, once

```
npm run load:data
```

This builds the data through the app's own commands, so it is as real as data made on the screens. It takes about an hour and a half:

| What | How many |
|---|---|
| People | 200 who take part, plus one who owns every sealed page |
| SBUs and groups | 5 SBUs, 4 groups in each |
| Spaces | 16 of 500 pages, one of 2,000 pages, 4 small ones shared with another SBU, and one for live editing |
| Pages | 10,020, published 1 to 5 times each (about 30,000 versions) |
| Restricted pages | 500 restricted to a group and their owner, plus 500 "sealed" pages nobody in the run may view |
| Comments | 50,000, a third of them replies |
| Files | 5,000 notes and pictures |
| Also | Labels on a third of the pages; each person watches and stars 5 pages and watches a space; a waiting request to copy the 2,000-page space |

It goes into `scribehall_load_test`, with files in `.local/load/load/files`, and ends with a backup in `.local/load/load/backup`. `.local/load/load/data.json` tells the driver who may view what. It holds the run's one password, made at random for each build, so keep it on this machine.

Sealed pages carry the made-up word `quillfeather` in their title and text. Nobody in the run may view them, so any response that holds the word is a leak.

For a quick try, build a small set beside it:

```
npm run load:data -- --pages 100 --people 40 --suffix try
```

## 2. Build the app

```
npm run build
```

The run uses the production build, as a real installation would.

## 3. Run

```
npm run load
```

Each run restores the backup into a fresh database, starts the production build and the collaboration process on it, and plays the people. It takes about 35 minutes:

1. **Ramp, 5 minutes.** 100 people sign in one by one, each through the real sign-in.
2. **Steady, 20 minutes.** All 100 at work:
   - 12 editors on one page, each typing a few words every 2 seconds and moving their cursor.
   - 18 more editors, three to each of 6 pages.
   - 10 people in headless Chromium using the screens: comments and replies, search, uploads of up to 10 MB, sharing, notifications, and publishing the busy page past the warning (4.7).
   - 60 readers over HTTP, waiting 5 to 20 seconds between steps. Of their steps, 45% are page screens, 15% search, 10% space homes, 10% home, and 5% each quick find, notifications, downloads and history.
   - After 3 minutes, the admin of SBU 1 accepts the copy of the 2,000-page space.
   - After 5 minutes, one of the 12 editors loses their access to the space.
3. **Step beyond, 5 minutes.** 100 more people join: 24 editors on two more pages, and 76 readers.
4. **Settle, 2 minutes.** Nobody does anything, so drafts are saved and notifications delivered.

Each person sends their own `X-Forwarded-For` address, and the app trusts one proxy, as it would behind the Phase 19 proxy. Rate limits stay on.

Options: `--users 100`, `--minutes 20`, `--ramp 5`, `--stress 100` (or `--no-stress`), `--settle 2`, `--no-copy`, and `--data load_try` for the small set. A quick try:

```
npm run load -- --data load_try --users 20 --minutes 2 --ramp 1 --no-stress --settle 1
```

## 4. Read the results

Each run writes `.local/load/results/<time>/`:

- `summary.md`: the criteria below, met or not, and the times of every kind of step.
- `results.json`: the same in full, with CPU and memory every 5 seconds.
- `web.log` and `collab.log`: the two processes' output.

The command exits with 1 if any criterion was missed.

| | Criterion, for the steady period |
|---|---|
| a | Page screen: median 500 ms or less, 95th percentile 1,000 ms or less. Other screens, search and quick find: 95th percentile 1,000 ms or less. Comments, publishing, sharing and uploads: 95th percentile 2,000 ms or less |
| b | Every change reaches all 12 editors within 500 ms at the 95th percentile, and 2 s at most. At the end, every editor's draft and the stored draft are identical, with every word still meant to be there |
| c | The editor who loses access is disconnected within 1 s, and what they type next never reaches the draft |
| d | No server errors, no refusals for too many requests, and no wrong answers (a page the person may view must open) |
| e | Nobody receives a sealed page's word, in any screen, search, notification or live message |
| f | Every notification is delivered within 60 s after the run |
| g | The memory of the web and collaboration processes grows by less than 10% over the last 10 steady minutes |

Times are measured by the driver, from sending the request to reading the last byte, so they include the time the driver's own process needs. `summary.md` gives the driver's event loop delay; if it is high, the machine was too busy to measure fairly.

The step beyond has no pass or fail. It shows what gives way first.

## Limits

- One machine plays every person, so the app competes with them for CPU. A real installation, with people on their own computers, has more room.
- Live editors use the same protocol client as the browser editor, without a browser. The browser test `tests/e2e/twelve-editors.spec.ts` covers 12 editors in real browsers.
- Emails aren't sent (no SMTP) and files aren't scanned.
