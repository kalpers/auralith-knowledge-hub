import { spawn, type ChildProcess } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import { eq } from "drizzle-orm";
import postgres from "postgres";
import * as Y from "yjs";

import { assertLoopbackAppUrl, loadLocalEnv, loadProcessEnv, postgresTool, switchToLoadDatabase } from "../../src/config/tooling-env";
import { closeDatabase, getDatabase } from "../../src/db";
import { organizations, spaces } from "../../src/db/schema";
import { restoreBackup } from "../../src/infrastructure/backup/backup";
import { DiskStorage } from "../../src/infrastructure/files/disk-storage";
import { loadLiveDraft } from "../../src/modules/collaboration/live-drafts";
import { CONTENT_FIELD } from "../../src/modules/collaboration/live-protocol";
import { setSpaceAccess } from "../../src/modules/spaces/spaces";
import { actorFor } from "../helpers/accounts";
import { draftRow } from "../helpers/pages";
import { createEmptyTestDatabase, siblingTestDatabase } from "../helpers/test-database";
import { BrowserPerson } from "./browser-person";
import { HttpPerson } from "./http-person";
import { loadPaths, readLoadData, viewRule, type LoadData, type LoadPage } from "./load-data";
import { LiveEditor, LiveRoom } from "./live-editor";
import { COMMON_WORD, SEALED_MARKER, addressOf, nameOf, pick, removedEditor, roles, sbuAdmin, sbusOf, seeded, sentence } from "./load-plan";
import { ResourceSampler } from "./resources";
import { Recorder, StepError, codeOf, growth, weighted, type Phase, type Summary } from "./stats";

/**
 * The 100-person load run (Phase 18 D1 to D9):
 *
 *   npm run build
 *   npm run load                                   5 + 20 + 5 + 2 minutes
 *   npm run load -- --users 20 --minutes 2 --ramp 1 --stress 0 --data load_try
 *
 * Restores the data's backup into a fresh database, starts the production build and the
 * collaboration process on it, plays the people, then checks D7 and writes the results to
 * `.local/load/results/<time>/`. Only on this machine, only on a `…_load…_test` database.
 */

const BASE_URL = "http://127.0.0.1:3100";
const COLLAB_URL = "ws://127.0.0.1:3101";
const MINUTE = 60_000;

const READER_MIX = { page: 45, search: 15, space: 10, home: 10, "quick-find": 5, notifications: 5, file: 5, history: 5 };
const BROWSER_MIX = { comment: 25, reply: 15, search: 15, upload: 10, share: 10, notifications: 15, publish: 10 };

const random = seeded(1818);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const between = (low: number, high: number) => low + random() * (high - low);

type Options = { users: number; minutes: number; ramp: number; stress: number; settle: number; data: string; copy: boolean };

function options(): Options {
  const { values } = parseArgs({
    options: {
      users: { type: "string", default: "100" },
      minutes: { type: "string", default: "20" },
      ramp: { type: "string", default: "5" },
      stress: { type: "string", default: "100" },
      "no-stress": { type: "boolean" },
      settle: { type: "string", default: "2" },
      data: { type: "string", default: "load" },
      "no-copy": { type: "boolean" },
    },
  });
  return {
    users: Number(values.users),
    minutes: Number(values.minutes),
    ramp: Number(values.ramp),
    stress: values["no-stress"] ? 0 : Number(values.stress),
    settle: Number(values.settle),
    data: values.data!,
    copy: !values["no-copy"],
  };
}

function startProcess(name: string, args: string[], env: NodeJS.ProcessEnv, logFolder: string): ChildProcess {
  const log = createWriteStream(path.join(logFolder, `${name}.log`));
  const child = spawn(process.execPath, args, { env, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout!.pipe(log);
  child.stderr!.pipe(log);
  return child;
}

/** Stops a process and anything it started, which `kill` alone doesn't on Windows. */
function stopProcess(child: ChildProcess): void {
  if (child.exitCode !== null || !child.pid) return;
  if (process.platform === "win32") spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  else child.kill();
}

async function waitFor(url: string, timeoutMs: number): Promise<void> {
  const started = performance.now();
  while (performance.now() - started < timeoutMs) {
    if (await fetch(url).then((response) => response.ok, () => false)) return;
    await sleep(500);
  }
  throw new Error(`${url} did not answer`);
}

function quickFindActionId(): string {
  const manifest = JSON.parse(readFileSync(".next/server/server-reference-manifest.json", "utf8")) as {
    node: Record<string, { exportedName?: string }>;
  };
  const found = Object.entries(manifest.node).find(([, entry]) => entry.exportedName === "quickFindAction");
  if (!found) throw new Error("quickFindAction is not in the build");
  return found[0];
}

class Run {
  readonly recorder = new Recorder();
  readonly leaks: { kind: string; person: number }[] = [];
  readonly mayView: (person: number, page: LoadPage) => boolean;
  readonly rooms: { main: LiveRoom; side: LiveRoom[]; stress: LiveRoom[] };
  readonly editors: LiveEditor[] = [];
  readonly people = new Map<number, HttpPerson>();
  readonly browsers = new Map<number, BrowserPerson>();
  stopReading = false;
  stopEditing = false;
  removal: { person: number; at?: number; disconnectedMs?: number; word?: string } | undefined;
  copy: { start?: number; end?: number; ok?: boolean } = {};
  private readonly quickFind = quickFindActionId();

  constructor(readonly data: LoadData) {
    this.mayView = viewRule(data, sbusOf);
    const room = (name: string) => new LiveRoom(name, (ms) => this.recorder.add(`live:${name.split(" ")[0]}`, ms));
    this.rooms = {
      main: room("main"),
      side: data.live.side.map((_, index) => room(`side ${index}`)),
      stress: data.live.stress.map((_, index) => room(`stress ${index}`)),
    };
  }

  visiblePages(person: number): LoadPage[] {
    return this.data.pages.filter((page) => this.mayView(person, page));
  }

  private leakCheck(kind: string, person: number, body: string): void {
    if (body.includes(SEALED_MARKER)) {
      this.leaks.push({ kind, person });
      throw new StepError("leak");
    }
  }

  private word(): string {
    return random() < 0.1 ? COMMON_WORD : sentence(random, 1).slice(0, -1).toLowerCase();
  }

  private pageUrl(page: { spaceId: string; slug: string }): string {
    return `/spaces/${page.spaceId}/pages/${encodeURIComponent(page.slug)}`;
  }

  async signIn(person: number): Promise<HttpPerson> {
    const http = new HttpPerson(BASE_URL, addressOf(person));
    await this.recorder.time("sign-in", () => http.signIn(this.data.people[person].email, this.data.password));
    this.people.set(person, http);
    return http;
  }

  /** A reader over HTTP: screens, search, quick find and downloads, 5 to 20 s apart (D3). */
  async reader(person: number): Promise<void> {
    const http = await this.signIn(person);
    const pages = this.visiblePages(person);
    const pageIds = new Set(pages.map((page) => page.id));
    const files = this.data.files.filter((file) => pageIds.has(file.pageId));
    const spaces = [...new Set(pages.map((page) => page.spaceId))];
    while (!this.stopReading) {
      const step = weighted(READER_MIX, random);
      const page = pick(random, pages);
      await this.recorder
        .time(step, async () => {
          const body = await (async () => {
            switch (step) {
              case "page":
                return http.get(this.pageUrl(page));
              case "search":
                return http.get(`/search?q=${encodeURIComponent(this.word())}`);
              case "space":
                return http.get(`/spaces/${pick(random, spaces)}`);
              case "home":
                return http.get("/");
              case "quick-find":
                return http.action("/", this.quickFind, [this.word().slice(0, 4)]);
              case "notifications":
                return http.get("/notifications");
              case "file":
                return files.length > 0 ? String(await http.download(`/api/files/${pick(random, files).id}/1`)) : "";
              case "history":
                return http.get(`${this.pageUrl(page)}/history`);
            }
          })();
          this.leakCheck(step, person, body);
        })
        .catch(() => undefined);
      await sleep(between(5_000, 20_000));
    }
  }

  /** A live editor typing a few words every 2 s (D3). */
  async editor(person: number, room: LiveRoom, page: { id: string }, stopAt?: () => boolean): Promise<void> {
    const http = await this.signIn(person);
    const editor = await this.recorder.time("live-open", () => LiveEditor.open(http, person, room, page.id, COLLAB_URL));
    this.editors.push(editor);
    while (!this.stopEditing && !stopAt?.()) {
      if (this.removal?.person === person && this.removal.at !== undefined) {
        // Removed: one more edit, which must never reach the draft (D7 c).
        if (editor.disconnectedAt === undefined) await sleep(100);
        else {
          this.removal.word = editor.type(sentence(random, 3));
          return;
        }
        continue;
      }
      editor.type(sentence(random, 4));
      await sleep(between(1_500, 2_500));
    }
  }

  /** A person on the screens, 10 to 30 s between workflows (D3). */
  async browserPerson(person: number, browser: Awaited<ReturnType<typeof BrowserPerson.launch>>): Promise<void> {
    const email = this.data.people[person].email;
    const user = await this.recorder.time("b:sign-in", () => BrowserPerson.open(browser, BASE_URL, addressOf(person), email, this.data.password));
    this.browsers.set(person, user);
    const pages = this.visiblePages(person).filter((page) => page.hidden === null);
    const colleagues = this.data.sbus[sbusOf(person)[0]].members.filter((other) => other !== person);
    let commented = false;
    while (!this.stopReading) {
      const step = weighted(BROWSER_MIX, random);
      const page = pick(random, pages);
      const kind = step === "reply" && !commented ? "comment" : step;
      await this.recorder
        .time(`b:${kind}`, async () => {
          switch (kind) {
            case "comment":
              await user.comment(this.pageUrl(page), sentence(random, 8), SEALED_MARKER);
              commented = true;
              return;
            case "reply":
              await user.reply(sentence(random, 6));
              return;
            case "search":
              return user.search(this.word(), SEALED_MARKER);
            case "upload": {
              const size = Math.round(between(100_000, 10_000_000));
              return user.upload(this.pageUrl(page), `load-${person}-${Date.now()}.txt`, Buffer.alloc(size, "scribehall load test\n"));
            }
            case "share":
              return user.share(this.pageUrl(page), nameOf(pick(random, colleagues)));
            case "notifications":
              return user.notifications(SEALED_MARKER);
            case "publish":
              return user.publishWhileOthersEdit(this.pageUrl({ spaceId: this.data.live.spaceId, slug: this.data.live.main.slug }), "Live planning notes");
          }
        })
        .catch((error: unknown) => {
          if (codeOf(error) === "leak") this.leaks.push({ kind: `b:${kind}`, person });
        });
      // After a reply the screen moves on; the next reply needs a fresh comment.
      if (kind !== "comment") commented = false;
      await sleep(between(10_000, 30_000));
    }
  }

  /** In the steady period, a space admin takes a main editor's access away (D3, D7 c). */
  async removeEditor(person: number): Promise<void> {
    this.removal = { person };
    const admin = await actorFor({ id: this.data.people[sbuAdmin(0)].id, organizationId: await this.organizationId() });
    const editor = this.editors.find((found) => found.person === person);
    if (!editor) throw new Error("The editor to remove isn't connected");
    const started = performance.now();
    this.removal.at = started;
    await setSpaceAccess(getDatabase(), admin, {
      spaceId: this.data.live.spaceId,
      principal: { type: "user", id: this.data.people[person].id },
      permissions: [],
      expectedVersion: await this.spaceVersion(this.data.live.spaceId),
    });
    while (editor.disconnectedAt === undefined && performance.now() - started < 30_000) await sleep(10);
    this.removal.disconnectedMs = editor.disconnectedAt === undefined ? undefined : editor.disconnectedAt - started;
    this.rooms.main.leave(person);
  }

  /** SBU 1's admin accepts the 2,000-page copy on the screens (D13). */
  async acceptCopy(browser: BrowserPerson): Promise<void> {
    this.copy.start = performance.now();
    await this.recorder
      .time("b:copy-accept", () => browser.acceptCopy())
      .then(() => (this.copy.ok = true), () => (this.copy.ok = false));
    this.copy.end = performance.now();
  }

  private async organizationId(): Promise<string> {
    const [row] = await getDatabase().select({ id: organizations.id }).from(organizations);
    return row.id;
  }

  private async spaceVersion(spaceId: string): Promise<number> {
    const [row] = await getDatabase().select({ version: spaces.version }).from(spaces).where(eq(spaces.id, spaceId));
    return row.version;
  }
}

type DraftCheck = { room: string; editors: number; identical: boolean; storedMatches: boolean; missingWords: number; removedWordStored?: boolean };

async function checkDrafts(run: Run): Promise<DraftCheck[]> {
  const checks: DraftCheck[] = [];
  const pages = [
    { room: run.rooms.main, page: run.data.live.main },
    ...run.rooms.side.map((room, index) => ({ room, page: run.data.live.side[index] })),
    ...run.rooms.stress.map((room, index) => ({ room, page: run.data.live.stress[index] })),
  ];
  for (const { room, page } of pages) {
    const editors = run.editors.filter((editor) => editor.room === room && editor.person !== run.removal?.person);
    if (editors.length === 0) continue;
    const { generation } = await draftRow(page.id);
    const stored = new Y.Doc();
    await loadLiveDraft(getDatabase(), { pageId: page.id, generation }, stored);
    const storedText = stored.getXmlFragment(CONTENT_FIELD).toString();
    const first = editors[0].json;
    const missingWords = editors.flatMap((editor) => editor.kept()).filter((word) => !new RegExp(`${word}\\b`).test(storedText)).length;
    const removed = run.removal?.word && room === run.rooms.main ? storedText.includes(run.removal.word) : undefined;
    checks.push({
      room: room.name,
      editors: editors.length,
      identical: editors.every((editor) => editor.json === first),
      storedMatches: storedText === first,
      missingWords,
      ...(removed !== undefined && { removedWordStored: removed }),
    });
  }
  return checks;
}

type Criterion = { id: string; what: string; target: string; measured: string; met: boolean };

function criteria(run: Run, steady: Summary[], drafts: DraftCheck[], outboxMs: number | undefined, memory: Record<string, number>): Criterion[] {
  const by = (kind: string) => steady.find((summary) => summary.kind === kind);
  const within = (kinds: string[], field: "p95" | "median" | "max", limit: number) => {
    const found = kinds.map(by).filter((summary): summary is Summary => summary !== undefined);
    const worst = Math.max(...found.map((summary) => summary[field]));
    return { measured: `${found.map((summary) => `${summary.kind} ${summary[field]}`).join(", ")} ms`, met: found.length > 0 && worst <= limit };
  };
  const page = by("page");
  const failures = steady.reduce((sum, summary) => sum + summary.failures, 0);
  const limited = steady.reduce((sum, summary) => sum + (summary.codes["429"] ?? 0), 0);
  const list: Criterion[] = [
    { id: "a", what: "Page screen median", target: "≤ 500 ms", measured: `${page?.median} ms`, met: (page?.median ?? Infinity) <= 500 },
    { id: "a", what: "Page screen 95th percentile", target: "≤ 1,000 ms", measured: `${page?.p95} ms`, met: (page?.p95 ?? Infinity) <= 1_000 },
    { id: "a", what: "Other screens, search, quick find, 95th percentile", target: "≤ 1,000 ms", ...within(["space", "home", "notifications", "history", "search", "quick-find", "file"], "p95", 1_000) },
    { id: "a", what: "Actions, 95th percentile", target: "≤ 2,000 ms", ...within(["b:comment", "b:reply", "b:publish", "b:share", "b:upload"], "p95", 2_000) },
    { id: "b", what: "A change reaches all 12 editors, 95th percentile", target: "≤ 500 ms", ...within(["live:main"], "p95", 500) },
    { id: "b", what: "A change reaches all 12 editors, slowest", target: "≤ 2,000 ms", ...within(["live:main"], "max", 2_000) },
    {
      id: "b",
      what: "Drafts identical, every word kept",
      target: "all pages",
      measured: drafts.map((check) => `${check.room}: ${check.identical && check.storedMatches ? "identical" : "DIFFERENT"}, ${check.missingWords} missing`).join("; "),
      met: drafts.length > 0 && drafts.every((check) => check.identical && check.storedMatches && check.missingWords === 0),
    },
    {
      id: "c",
      what: "Removed editor disconnected",
      target: "≤ 1,000 ms, next edit refused",
      measured: run.removal ? `${run.removal.disconnectedMs === undefined ? "not disconnected" : `${Math.round(run.removal.disconnectedMs)} ms`}, edit ${drafts.find((check) => check.room === "main")?.removedWordStored ? "STORED" : "refused"}` : "not run",
      met: run.removal?.disconnectedMs !== undefined && run.removal.disconnectedMs <= 1_000 && drafts.find((check) => check.room === "main")?.removedWordStored === false,
    },
    { id: "d", what: "Failed steps (5xx, 429, wrong answers)", target: "0", measured: `${failures} (${limited} limited)`, met: failures === 0 },
    { id: "e", what: "Hidden content received", target: "0", measured: String(run.leaks.length), met: run.leaks.length === 0 },
    { id: "f", what: "Notifications delivered after the run", target: "≤ 60 s", measured: outboxMs === undefined ? "not drained" : `${Math.round(outboxMs / 1000)} s`, met: outboxMs !== undefined && outboxMs <= 60_000 },
    {
      id: "g",
      what: "Memory growth over the last 10 steady minutes",
      target: "< 10%",
      measured: Object.entries(memory).map(([name, value]) => `${name} ${(value * 100).toFixed(1)}%`).join(", "),
      met: Object.values(memory).every((value) => value < 0.1),
    },
  ];
  return list;
}

function table(summaries: Summary[]): string {
  const rows = summaries.map((s) => `| ${s.kind} | ${s.count} | ${s.failures}${Object.keys(s.codes).length ? ` (${Object.entries(s.codes).map(([code, n]) => `${code}: ${n}`).join(", ")})` : ""} | ${s.median} | ${s.p95} | ${s.p99} | ${s.max} |`);
  return ["| Step | Count | Failed | Median ms | 95th ms | 99th ms | Max ms |", "|---|---|---|---|---|---|---|", ...rows].join("\n");
}

async function main() {
  const settings = options();
  loadLocalEnv();
  assertLoopbackAppUrl(BASE_URL);
  const data = readLoadData(settings.data);
  if (settings.users + settings.stress > data.size.people) throw new Error(`The data has ${data.size.people} people`);
  const paths = loadPaths(settings.data);
  const urls = siblingTestDatabase(settings.data);
  const runFiles = path.join(paths.root, "run-files");
  switchToLoadDatabase({ ...urls, fileDirectory: runFiles });
  if (!existsSync(".next/BUILD_ID")) throw new Error("Run npm run build first");
  if (await fetch(`${BASE_URL}/api/health`).then(() => true, () => false)) throw new Error("Something is on port 3100. Stop npm run dev first");

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const results = path.join(paths.results, stamp);
  mkdirSync(results, { recursive: true });
  const log = (line: string) => process.stdout.write(`[${new Date().toISOString().slice(11, 19)}] ${line}\n`);

  // A fresh copy of the data for every run (D5).
  log("Restoring the data");
  await createEmptyTestDatabase(urls.ownerUrl);
  rmSync(runFiles, { recursive: true, force: true });
  mkdirSync(runFiles, { recursive: true });
  await restoreBackup(
    { ownerUrl: urls.ownerUrl, runtimeUrl: urls.runtimeUrl, storage: new DiskStorage(runFiles), tools: { pgDump: postgresTool("pg_dump"), pgRestore: postgresTool("pg_restore") } },
    path.resolve(paths.backup),
  );

  const env = loadProcessEnv({ ...urls, fileDirectory: runFiles });
  const web = startProcess("web", ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "3100"], env, results);
  const collab = startProcess("collab", ["node_modules/tsx/dist/cli.mjs", "src/collaboration-server/main.ts"], env, results);
  const owner = postgres(urls.ownerUrl, { max: 2, onnotice: () => {} });
  const sampler = new ResourceSampler({ web: web.pid!, collab: collab.pid!, driver: process.pid }, owner, new URL(urls.runtimeUrl).pathname.slice(1));
  try {
    await waitFor(`${BASE_URL}/api/health`, 120_000);
    await waitFor("http://127.0.0.1:3101/health", 60_000);
    log("Web and collaboration processes are up");
    const run = new Run(data);
    sampler.start();

    const split = roles(settings.users, settings.stress);
    const browser = await BrowserPerson.launch();
    const sideOf = (index: number) => Math.floor(index / Math.ceil(split.sideEditors.length / data.live.side.length));
    const start = (person: number): Promise<void> => {
      if (split.browsers.includes(person)) return run.browserPerson(person, browser);
      const main = split.mainEditors.indexOf(person);
      if (main >= 0) return run.editor(person, run.rooms.main, data.live.main);
      const side = split.sideEditors.indexOf(person);
      if (side >= 0) return run.editor(person, run.rooms.side[sideOf(side)], data.live.side[sideOf(side)]);
      const stress = split.stressEditors.indexOf(person);
      if (stress >= 0) {
        const which = stress % data.live.stress.length;
        return run.editor(person, run.rooms.stress[which], data.live.stress[which]);
      }
      return run.reader(person);
    };
    const loops: Promise<void>[] = [];
    const launch = (person: number) =>
      loops.push(
        start(person).catch((error: unknown) => {
          run.recorder.add("person-failed", 0, false, codeOf(error));
          log(`Person ${person} stopped: ${codeOf(error)}`);
        }),
      );

    // Ramp: people sign in one by one (D1).
    const steadyPeople = [...split.browsers, ...split.mainEditors, ...split.sideEditors, ...split.readers];
    const order = [...steadyPeople].sort(() => random() - 0.5);
    log(`Ramp: ${order.length} people over ${settings.ramp} minutes`);
    for (const person of order) {
      launch(person);
      await sleep((settings.ramp * MINUTE) / order.length);
    }

    run.recorder.phase = "steady";
    const steadyStart = performance.now();
    log(`Steady: ${settings.minutes} minutes`);
    const removeAt = Math.min(5 * MINUTE, (settings.minutes * MINUTE) / 2);
    const copyAt = Math.min(3 * MINUTE, (settings.minutes * MINUTE) / 4);
    const events = [
      sleep(removeAt).then(async () => {
        log("Removing an editor from the live space");
        await run.removeEditor(removedEditor(split.mainEditors));
        log(`Disconnected after ${run.removal?.disconnectedMs === undefined ? "—" : Math.round(run.removal.disconnectedMs)} ms`);
      }),
      settings.copy && split.browsers.includes(sbuAdmin(1))
        ? sleep(copyAt).then(async () => {
            const admin = run.browsers.get(sbuAdmin(1));
            if (!admin) throw new Error("SBU 1's admin isn't signed in");
            log("Accepting the 2,000-page copy");
            await run.acceptCopy(admin);
            log(`Copy ${run.copy.ok ? "done" : "FAILED"} in ${Math.round(((run.copy.end ?? 0) - (run.copy.start ?? 0)) / 1000)} s`);
          })
        : Promise.resolve(),
    ];
    await sleep(settings.minutes * MINUTE);
    await Promise.all(events);
    const steadyEnd = performance.now();

    if (settings.stress > 0) {
      run.recorder.phase = "stress";
      const extra = [...split.stressEditors, ...split.stressReaders];
      log(`Stress: ${extra.length} more people for 5 minutes`);
      for (const person of extra) {
        launch(person);
        await sleep(MINUTE / extra.length);
      }
      await sleep(4 * MINUTE);
    }

    run.recorder.phase = "settle";
    run.stopEditing = true;
    run.stopReading = true;
    const settleStart = performance.now();
    log(`Settle: ${settings.settle} minutes with nobody editing`);
    // Delivery is timed from when the last change was made.
    let outboxMs: number | undefined;
    const pending = async () =>
      (
        await owner<{ count: number }[]>`
          select count(*)::int as count from outbox_events
          where status in ('pending', 'processing') and event like 'notifications.%' and available_at <= now()`
      )[0].count;
    while (performance.now() - settleStart < 5 * MINUTE) {
      if ((await pending()) === 0) {
        outboxMs = performance.now() - settleStart;
        break;
      }
      await sleep(1_000);
    }
    await sleep(Math.max(0, settings.settle * MINUTE - (performance.now() - settleStart)));
    await Promise.race([Promise.all(loops), sleep(2 * MINUTE)]);
    const drafts = await checkDrafts(run);
    sampler.stop();

    // D7 g: memory over the last 10 minutes of the steady period.
    const windowStart = Math.max(steadyStart, steadyEnd - 10 * MINUTE);
    const memory: Record<string, number> = {};
    for (const name of ["web", "collab"]) {
      const series = sampler.samples
        .filter((sample) => sample.at >= windowStart && sample.at <= steadyEnd && sample.processes[name])
        .map((sample): [number, number] => [sample.at, sample.processes[name].memoryMb]);
      memory[name] = growth(series);
    }
    const phases: Phase[] = ["ramp", "steady", "stress", "settle"];
    const summaries = Object.fromEntries(phases.map((phase) => [phase, run.recorder.summaries(phase)]));
    const steady = summaries.steady;
    const checks = criteria(run, steady, drafts, outboxMs, memory);
    const copyWindow =
      run.copy.start !== undefined && run.copy.end !== undefined
        ? (() => {
            const during = run.recorder.samples.filter((s) => s.kind === "page" && s.ok && s.at >= run.copy.start! && s.at <= run.copy.end!);
            const outside = run.recorder.samples.filter((s) => s.kind === "page" && s.ok && s.phase === "steady" && (s.at < run.copy.start! || s.at > run.copy.end!));
            const p95 = (list: typeof during) => {
              const sorted = list.map((s) => s.ms).sort((a, b) => a - b);
              return Math.round(sorted[Math.max(0, Math.ceil(sorted.length * 0.95) - 1)] ?? NaN);
            };
            return { seconds: Math.round((run.copy.end! - run.copy.start!) / 1000), ok: run.copy.ok, pageP95During: p95(during), pageP95Outside: p95(outside), pagesDuring: during.length };
          })()
        : undefined;
    const peak = (name: string, field: "cpu" | "memoryMb", phase: [number, number]) =>
      Math.max(0, ...sampler.samples.filter((s) => s.at >= phase[0] && s.at <= phase[1] && s.processes[name]).map((s) => s.processes[name][field]));
    const steadyWindow: [number, number] = [steadyStart, steadyEnd];
    const resources = Object.fromEntries(
      ["web", "collab", "driver"].map((name) => [name, { peakCpu: peak(name, "cpu", steadyWindow), peakMemoryMb: peak(name, "memoryMb", steadyWindow) }]),
    );
    const steadySamples = sampler.samples.filter((s) => s.at >= steadyStart && s.at <= steadyEnd);
    const database = {
      peakActive: Math.max(0, ...steadySamples.map((s) => s.database.active)),
      peakWaitingOnLocks: Math.max(0, ...steadySamples.map((s) => s.database.waitingOnLocks)),
      peakPostgresCpu: Math.max(0, ...steadySamples.map((s) => s.postgresContainer?.cpu ?? 0)),
      peakDriverLoopDelayMs: Math.max(0, ...steadySamples.map((s) => s.driverLoopDelayMs)),
    };

    writeFileSync(
      path.join(results, "results.json"),
      JSON.stringify({ settings, data: { builtAt: data.builtAt, size: data.size }, summaries, criteria: checks, drafts, removal: run.removal, copy: copyWindow, resources, database, leaks: run.leaks, samples: sampler.samples }, null, 1),
    );
    const markdown = [
      `# Load run ${stamp}`,
      "",
      `${settings.users} people for ${settings.minutes} minutes after a ${settings.ramp}-minute ramp${settings.stress ? `, then ${settings.users + settings.stress} for 5 minutes` : ""}. Data built ${data.builtAt}: ${data.size.pages} pages.`,
      "",
      "## Criteria (D7)",
      "",
      "| | Criterion | Target | Measured | Met |",
      "|---|---|---|---|---|",
      ...checks.map((c) => `| ${c.id} | ${c.what} | ${c.target} | ${c.measured} | ${c.met ? "Yes" : "**No**"} |`),
      "",
      "## Steady period",
      "",
      table(steady),
      "",
      ...(settings.stress > 0 ? ["## Step beyond (D9)", "", table(summaries.stress), ""] : []),
      "## Resources in the steady period (D8)",
      "",
      `Peak CPU (cores) and memory: ${Object.entries(resources).map(([name, value]) => `${name} ${value.peakCpu} / ${value.peakMemoryMb} MB`).join("; ")}. PostgreSQL container peak CPU ${database.peakPostgresCpu.toFixed(2)} cores. Database connections active at most ${database.peakActive}, waiting on locks at most ${database.peakWaitingOnLocks}. Driver event loop delay at most ${database.peakDriverLoopDelayMs} ms (99th percentile per 5 s).`,
      "",
      ...(copyWindow ? ["## Copy during the run (D13)", "", `Accepting the 2,000-page copy took ${copyWindow.seconds} s (${copyWindow.ok ? "done" : "failed"}). Page screen 95th percentile during it: ${copyWindow.pageP95During} ms over ${copyWindow.pagesDuring} views; otherwise ${copyWindow.pageP95Outside} ms.`, ""] : []),
    ].join("\n");
    writeFileSync(path.join(results, "summary.md"), markdown);
    log(`Results in ${results}`);
    process.stdout.write(`\n${markdown}\n`);
    for (const person of run.browsers.values()) await person.close().catch(() => undefined);
    await browser.close();
    for (const editor of run.editors) editor.close();
    process.exitCode = checks.every((check) => check.met) ? 0 : 1;
  } finally {
    sampler.stop();
    stopProcess(web);
    stopProcess(collab);
    await owner.end();
    await closeDatabase();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? (error.stack ?? error.message) : "Unknown error");
  process.exit(1);
});
