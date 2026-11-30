import { spawn } from "node:child_process";
import { performance } from "node:perf_hooks";
import { parseArgs } from "node:util";

import { loadLocalEnv, loadProcessEnv, switchToLoadDatabase } from "../../src/config/tooling-env";
import { closeDatabase, getDatabase } from "../../src/db";
import { listComments } from "../../src/modules/comments/listing";
import { listPageFiles } from "../../src/modules/files/files";
import { getPageWatch } from "../../src/modules/notifications/watching";
import { listMyPageRequests } from "../../src/modules/pages/access-requests";
import { getPage } from "../../src/modules/pages/pages";
import { getSpaceSidebar } from "../../src/modules/pages/space-sidebar";
import { getPageLabels } from "../../src/modules/search/labels";
import { isFavorite } from "../../src/modules/search/personal-lists";
import { actorFor } from "../helpers/accounts";
import { siblingTestDatabase } from "../helpers/test-database";
import { HttpPerson } from "./http-person";
import { loadPaths, readLoadData, viewRule } from "./load-data";
import { addressOf, sbusOf } from "./load-plan";
import { percentile } from "./stats";

/**
 * Phase 18 D11, by Phase 16 D22's method: the page screen for a page in a 500-page space, on the
 * production build with nobody else using it, median of 7 after one to warm up. Also times each of
 * the screen's loads on its own, to show where the time goes. Run after `npm run load:data` and
 * `npm run build`, with nothing on port 3100:
 *
 *   npx tsx tests/load/measure-page.ts
 */
const BASE_URL = "http://127.0.0.1:3100";
const RUNS = 7;

const median = (values: number[]) => Math.round(percentile([...values].sort((a, b) => a - b), 0.5));

async function timed(runs: number, work: () => Promise<unknown>): Promise<number[]> {
  const times: number[] = [];
  await work();
  for (let index = 0; index < runs; index += 1) {
    const started = performance.now();
    await work();
    times.push(performance.now() - started);
  }
  return times;
}

async function main() {
  const { values } = parseArgs({ options: { data: { type: "string", default: "load" } } });
  loadLocalEnv();
  const data = readLoadData(values.data);
  const urls = siblingTestDatabase(values.data!);
  const files = loadPaths(values.data).files;
  switchToLoadDatabase({ ...urls, fileDirectory: files });
  const mayView = viewRule(data, sbusOf);

  // A reader in SBU 0, and a page they may view, two levels down in a 500-page space.
  const person = data.people.find((found) => sbusOf(found.index).length === 1 && sbusOf(found.index)[0] === 0 && found.index >= 40)!;
  const space = data.spaces.find((found) => found.kind === "large" && found.sbu === 0)!;
  const page = data.pages.find((found) => found.spaceId === space.id && found.depth === 2 && mayView(person.index, found))!;
  const pageUrl = `/spaces/${page.spaceId}/pages/${encodeURIComponent(page.slug)}`;

  // Each load on its own, in this process.
  const actor = await actorFor({ id: person.id, organizationId: (await getDatabase().query.organizations.findFirst())!.id });
  const database = getDatabase();
  const loads: Record<string, () => Promise<unknown>> = {
    page: () => getPage(database, actor, { spaceId: page.spaceId, slug: page.slug }),
    requests: () => listMyPageRequests(database, actor, page.id),
    watch: () => getPageWatch(database, actor, page.id),
    files: () => listPageFiles(database, actor, page.id),
    comments: () => listComments(database, actor, { pageId: page.id, view: "page" }),
    labels: () => getPageLabels(database, actor, page.id),
    favorite: () => isFavorite(database, actor, { pageId: page.id }),
    sidebar: () => getSpaceSidebar(database, actor, page.spaceId),
  };
  process.stdout.write(`Loads for a page in a ${space.pages}-page space (median of ${RUNS} ms):\n`);
  let total = 0;
  for (const [name, load] of Object.entries(loads)) {
    const value = median(await timed(RUNS, load));
    total += value;
    process.stdout.write(`  ${name.padEnd(10)} ${value}\n`);
  }
  process.stdout.write(`  ${"sum".padEnd(10)} ${total}\n`);
  await closeDatabase();

  // The whole screen, from the production build.
  const web = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "3100"], {
    env: loadProcessEnv({ ...urls, fileDirectory: files }),
    stdio: "ignore",
  });
  try {
    for (let tries = 0; !(await fetch(`${BASE_URL}/api/health`).then((r) => r.ok, () => false)); tries += 1) {
      if (tries > 120) throw new Error("The web process didn't start");
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    const http = new HttpPerson(BASE_URL, addressOf(person.index));
    await http.signIn(person.email, data.password);
    let size = 0;
    const screen = await timed(RUNS, async () => {
      size = (await http.get(pageUrl)).length;
    });
    const home = await timed(RUNS, () => http.get(`/spaces/${space.id}`));
    process.stdout.write(`Page screen: median ${median(screen)} ms (${screen.map(Math.round).join(", ")}), ${Math.round(size / 1024)} KB\n`);
    process.stdout.write(`Space home: median ${median(home)} ms\n`);
  } finally {
    if (process.platform === "win32") spawn("taskkill", ["/pid", String(web.pid), "/T", "/F"], { stdio: "ignore" });
    else web.kill();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? (error.stack ?? error.message) : "Unknown error");
  process.exit(1);
});
