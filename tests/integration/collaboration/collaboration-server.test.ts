import { HocuspocusProvider } from "@hocuspocus/provider";
import type { Server } from "@hocuspocus/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createCollaborationServer, TEST_DOCUMENT } from "@/collaboration-server/server";
import { isCollaborationHealthy } from "@/infrastructure/health/check-health";

let server: Server | undefined;
const providers: HocuspocusProvider[] = [];

async function start(allowTestDocument: boolean) {
  server = createCollaborationServer({ host: "127.0.0.1", port: 0, allowTestDocument });
  await server.listen();
  return server.address.port;
}

function connect(port: number, name: string) {
  const provider = new HocuspocusProvider({
    url: `ws://127.0.0.1:${port}`,
    name,
    token: "unused",
  });
  providers.push(provider);
  return provider;
}

function outcome(provider: HocuspocusProvider): Promise<"synced" | "refused"> {
  return new Promise((resolve) => {
    provider.on("synced", () => resolve("synced"));
    provider.on("authenticationFailed", () => resolve("refused"));
  });
}

afterEach(async () => {
  for (const provider of providers.splice(0)) provider.destroy();
  await server?.destroy();
  server = undefined;
});

describe("collaboration process", () => {
  it("exchanges an edit between two clients", async () => {
    const port = await start(true);
    const first = connect(port, TEST_DOCUMENT);
    const second = connect(port, TEST_DOCUMENT);
    expect(await Promise.all([outcome(first), outcome(second)])).toEqual(["synced", "synced"]);

    first.document.getText("body").insert(0, "Hello");
    await vi.waitFor(() => expect(second.document.getText("body").toString()).toBe("Hello"));
  });

  it("refuses an unknown document", async () => {
    const port = await start(true);
    expect(await outcome(connect(port, "another-document"))).toBe("refused");
  });

  it("refuses every document in production mode", async () => {
    const port = await start(false);
    expect(await outcome(connect(port, TEST_DOCUMENT))).toBe("refused");
  });

  it("answers health and nothing else over HTTP", async () => {
    const port = await start(false);
    expect(await isCollaborationHealthy(`http://127.0.0.1:${port}`)).toBe(true);
    expect((await fetch(`http://127.0.0.1:${port}/other`)).status).toBe(404);
  });
});
