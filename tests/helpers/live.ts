import { HocuspocusProvider } from "@hocuspocus/provider";
import { vi } from "vitest";
import * as Y from "yjs";

import { CollaborationServer, type Limits } from "../../src/collaboration-server/server";
import { getEnv } from "../../src/config/env";
import { getDatabase } from "../../src/db";
import { getLiveToken } from "../../src/modules/collaboration/live-access";
import { readDocument } from "../../src/modules/collaboration/live-document";
import { CONTENT_FIELD, type LiveMessage } from "../../src/modules/collaboration/live-protocol";
import { SCHEMA_VERSION } from "../../src/modules/pages/content";
import type { Actor } from "../../src/modules/permissions/authorize";

const servers = new Set<CollaborationServer>();
const clients = new Set<LiveClient>();

export async function startServer(limits: Partial<Limits> = {}): Promise<CollaborationServer> {
  const server = new CollaborationServer({
    host: "127.0.0.1",
    port: 0,
    limits: { storeDelayMs: 50, storeMaxDelayMs: 200, storeRetryMs: 200, ...limits },
  });
  servers.add(server);
  await server.start();
  return server;
}

export async function stopAll(): Promise<void> {
  for (const client of clients) client.destroy();
  clients.clear();
  for (const server of servers) await server.stop();
  servers.clear();
}

/** A browser's WebSocket, which says where it comes from. */
export function socketFrom(origin: string | undefined) {
  return class extends WebSocket {
    constructor(url: string) {
      super(url, { headers: origin ? { origin } : {} } as unknown as string[]);
    }
  };
}

type Options = {
  token?: string;
  documentName?: string;
  origin?: string;
  document?: Y.Doc;
};

export class LiveClient {
  readonly provider: HocuspocusProvider;
  readonly messages: LiveMessage[] = [];
  refused = 0;
  closed = 0;

  constructor(port: number, documentName: string, token: () => Promise<string>, options: Options) {
    this.provider = new HocuspocusProvider({
      url: `ws://127.0.0.1:${port}`,
      name: documentName,
      token,
      document: options.document ?? new Y.Doc(),
      WebSocketPolyfill: socketFrom(options.origin ?? new URL(getEnv().APP_BASE_URL).origin),
      // Fails the attempt, rather than trying for ever.
      maxAttempts: 1,
      onAuthenticationFailed: () => {
        this.refused += 1;
      },
      onDisconnect: () => {
        this.closed += 1;
      },
      onStateless: ({ payload }: { payload: string }) => {
        this.messages.push(JSON.parse(payload) as LiveMessage);
      },
    } as ConstructorParameters<typeof HocuspocusProvider>[0]);
    clients.add(this);
  }

  get document() {
    return this.provider.document;
  }

  get json(): string {
    return JSON.stringify(readDocument(this.document));
  }

  async synced(): Promise<this> {
    await vi.waitFor(() => {
      if (!this.provider.isSynced) throw new Error("Not synced");
    }, 5_000);
    return this;
  }

  /** Waits for the first answer. */
  async outcome(): Promise<"synced" | "refused" | "closed"> {
    return vi.waitFor(() => {
      if (this.refused) return "refused";
      if (this.provider.isSynced) return "synced";
      if (this.closed) return "closed";
      throw new Error("No answer");
    }, 5_000);
  }

  /** Adds a paragraph at the end. */
  type(value: string): void {
    const paragraph = new Y.XmlElement("paragraph");
    paragraph.insert(0, [new Y.XmlText(value)]);
    const body = this.document.getXmlFragment(CONTENT_FIELD);
    body.insert(body.length, [paragraph]);
  }

  /** Waits until the server has everything sent. */
  async sent(): Promise<void> {
    const request = `${Math.random()}`;
    this.provider.sendStateless(request);
    await this.message((message) => message.type === "received" && message.request === request);
  }

  async message(matches: (message: LiveMessage) => boolean): Promise<LiveMessage> {
    return vi.waitFor(() => {
      const found = this.messages.find(matches);
      if (!found) throw new Error("No message");
      return found;
    }, 5_000);
  }

  async wasClosed(): Promise<void> {
    await vi.waitFor(() => {
      if (!this.closed) throw new Error("Still open");
    }, 5_000);
  }

  destroy(): void {
    this.provider.destroy();
    clients.delete(this);
  }
}

/** Connects as a browser does, with a token of its own for each connection. */
export async function connect(
  server: CollaborationServer,
  actor: Actor,
  pageId: string,
  options: Options = {},
): Promise<LiveClient> {
  const ask = () => getLiveToken(getDatabase(), actor, { pageId, schemaVersion: SCHEMA_VERSION });
  const name = options.documentName ?? (await ask()).documentName;
  return new LiveClient(
    server.port,
    name,
    async () => options.token ?? (await ask()).token,
    options,
  );
}
