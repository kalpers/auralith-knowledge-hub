import { execFileSync } from "node:child_process";

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import * as schema from "../../../src/db/schema";
import { getPagePermissions } from "../../../src/modules/permissions/page-access";
import { createEmptyTestDatabase, siblingTestDatabase } from "../../helpers/test-database";
import { readLoadData, viewRule, type LoadData } from "../../load/load-data";
import { SEALED_MARKER, sbusOf } from "../../load/load-plan";

/**
 * The load test's data generator (Phase 18 D5) builds a small set with every kind of content, and
 * the driver's idea of who may view each page matches the permission engine's.
 */
const SUFFIX = "gen";
let urls: { ownerUrl: string; runtimeUrl: string };
let owner: ReturnType<typeof postgres>;
let data: LoadData;

beforeAll(() => {
  urls = siblingTestDatabase(`load_${SUFFIX}`);
  execFileSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", "tests/load/make-data.ts", "--pages", "50", "--people", "20", "--suffix", SUFFIX, "--no-backup"], {
    encoding: "utf8",
    stdio: "pipe",
  });
  owner = postgres(urls.ownerUrl, { max: 1, onnotice: () => {} });
  data = readLoadData(`load_${SUFFIX}`);
}, 600_000);

afterAll(async () => {
  await owner?.end();
  await createEmptyTestDatabase(urls.ownerUrl);
});

const count = async (table: string, where = "true") =>
  (await owner.unsafe<{ count: number }[]>(`select count(*)::int as count from ${table} where ${where}`))[0].count;

describe("the load data generator", () => {
  it("builds every kind of content", async () => {
    expect(await count("users")).toBe(21);
    expect(await count("sbus")).toBe(5);
    expect(await count("groups")).toBe(20);
    expect(await count("spaces", "type = 'sbu'")).toBe(22);
    expect(await count("pages")).toBe(data.pages.length + 1 + data.live.side.length + data.live.stress.length);
    expect(await count("page_versions")).toBeGreaterThan(await count("pages"));
    expect(await count("page_restrictions", "kind = 'view'")).toBeGreaterThanOrEqual(4);
    expect(await count("comments")).toBe(250);
    expect(await count("files")).toBe(25);
    expect(await count("page_labels")).toBeGreaterThan(0);
    expect(await count("watches")).toBeGreaterThan(0);
    expect(await count("favorites")).toBeGreaterThan(0);
    expect(await count("space_requests", "status <> 'done'")).toBe(1);
    expect(await count("notifications")).toBeGreaterThan(0);
    // Notices were delivered, so a run starts with nothing waiting but released bytes.
    expect(await count("outbox_events", "status = 'pending' and event like 'notifications.%'")).toBe(0);
    expect(data.pages.some((page) => page.hidden === "sealed")).toBe(true);
    expect(data.pages.some((page) => page.hidden !== null && page.hidden !== "sealed")).toBe(true);
  });

  it("marks every sealed page, and only sealed pages", async () => {
    const marked = await owner<{ id: string }[]>`select id from pages where title like ${`%${SEALED_MARKER}%`}`;
    expect(new Set(marked.map((row) => row.id))).toEqual(new Set(data.pages.filter((page) => page.hidden === "sealed").map((page) => page.id)));
  });

  it("agrees with the permission engine on who may view each page", async () => {
    const client = postgres(urls.runtimeUrl, { max: 1, onnotice: () => {} });
    const database = drizzle(client, { schema });
    const mayView = viewRule(data, sbusOf);
    const differences: string[] = [];
    try {
      await database.transaction(async (tx) => {
        for (const person of data.people.filter((found) => found.index !== data.keeperIndex)) {
          for (const page of data.pages) {
            const real = (await getPagePermissions(tx as never, person.id, page.id)).has("page.view");
            if (real !== mayView(person.index, page)) differences.push(`${person.index} ${page.id} ${real}`);
          }
        }
      });
    } finally {
      await client.end();
    }
    expect(differences).toEqual([]);
  }, 120_000);
});
