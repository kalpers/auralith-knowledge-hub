import { spawn, type ChildProcess } from "node:child_process";

import { afterEach, expect, it, vi } from "vitest";

import type { CollaborationServer } from "@/collaboration-server/server";
import { testWebProcessEnv } from "@/config/tooling-env";
import { isCollaborationHealthy } from "@/infrastructure/health/check-health";

import { actorFor, createUser } from "../../helpers/accounts";
import { connect, stopAll } from "../../helpers/live";
import { draftRow, makePage } from "../../helpers/pages";
import { createSbuRow, createSpaceRow } from "../../helpers/spaces";

const PORT = 3197;
const children: ChildProcess[] = [];
let output = "";

function start(port = PORT): ChildProcess {
  const child = spawn(
    process.execPath,
    ["--import", "tsx", "src/collaboration-server/main.ts"],
    { env: { ...testWebProcessEnv("dev"), COLLAB_PORT: String(port) } },
  );
  child.stdout.on("data", (data) => (output += String(data)));
  child.stderr.on("data", (data) => (output += String(data)));
  children.push(child);
  return child;
}

const healthy = () =>
  vi.waitFor(async () => {
    if (!(await isCollaborationHealthy(`http://127.0.0.1:${PORT}`))) throw new Error(output);
  }, 25_000);
const ended = (child: ChildProcess) =>
  new Promise<number | null>((resolve) =>
    child.exitCode === null && child.signalCode === null ? child.once("exit", resolve) : resolve(child.exitCode),
  );

afterEach(async () => {
  await stopAll();
  for (const child of children) child.kill("SIGKILL");
  await Promise.all(children.map(ended));
});

it("a killed process loses nothing a browser still has, and a second one won't start", async () => {
  const user = await createUser();
  const actor = await actorFor(user);
  const space = await createSpaceRow((await createSbuRow([], [user])).id);
  const page = await makePage(actor, space.id);

  const first = start();
  await healthy();
  // The process takes its site address from testWebProcessEnv, which may differ from .env.
  const origin = new URL(testWebProcessEnv("dev").APP_BASE_URL!).origin;
  const client = await connect({ port: PORT } as CollaborationServer, actor, page.id, { origin });
  await client.synced();
  client.type("typed just before SECRETWORDS");
  await client.sent();
  first.kill("SIGKILL");
  await ended(first);
  await client.wasClosed();
  client.type("typed while down");

  start();
  await healthy();
  const second = start(PORT + 1);
  await vi.waitFor(async () => {
    if (!client.provider.isSynced) await client.provider.connect();
    const text = JSON.stringify((await draftRow(page.id)).content);
    expect(text).toContain("typed just before");
    expect(text).toContain("typed while down");
  }, { timeout: 15_000, interval: 500 });

  expect(await ended(second)).toBe(1);
  expect(output).toContain("Collaboration process failed to start");
  // Every line is a log line without content.
  for (const line of output.trim().split("\n")) expect(line).toMatch(/^\{"time":/);
  expect(output).not.toContain("SECRETWORDS");
}, 90_000);
