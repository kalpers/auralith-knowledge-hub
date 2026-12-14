import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { setTimeout as delay } from "node:timers/promises";

import { Server, type Connection, type Document } from "@hocuspocus/server";
import { sql } from "drizzle-orm";
import type postgres from "postgres";

import { appUrl } from "@/config/runtime";
import { createDedicatedClient, getDatabase } from "@/db";
import { logger } from "@/infrastructure/logging/logger";
import { enforceLimit, RateLimitedError, RateLimiter } from "@/infrastructure/rate-limit/rate-limit";
import { requireLiveAccess } from "@/modules/collaboration/live-access";
import { readDocument, readTitle } from "@/modules/collaboration/live-document";
import { loadLiveDraft, storeLiveDraft, type DraftKey } from "@/modules/collaboration/live-drafts";
import {
  initialsOf,
  liveDocumentName,
  pickColor,
  readCanvasPresence,
  STORE_REQUEST,
  type LiveEditor,
  type LiveMessage,
} from "@/modules/collaboration/live-protocol";
import { readLiveToken } from "@/modules/collaboration/live-tokens";
import { withoutCommentMarks } from "@/modules/comments/anchors";
import { SCHEMA_VERSION } from "@/modules/pages/content";
import type { Actor } from "@/modules/permissions/authorize";

export const ACCESS_CHANNEL = "auralith_access";
const PING = "ping";

const limits = {
  storeDelayMs: 1_000,
  storeMaxDelayMs: 5_000,
  storeRetryMs: 2_000,
  recheckMs: 15_000,
  maxMessageBytes: 2 * 1024 * 1024,
  maxStateBytes: 8 * 1024 * 1024,
  maxConnectionsPerUser: 20,
  maxCursorLength: 2_000,
};
export type Limits = typeof limits;

/** Who a connection belongs to, and when their access was last checked. */
type Session = { actor: Actor; key: DraftKey; name: string; checkedAt: number };
type Context = { session?: Session };

/** What this process knows about an open document. */
type OpenDraft = {
  key: DraftKey;
  stateVersion: number;
  title: string;
  fingerprint: string | undefined;
  /** People whose accepted edits aren't stored yet. */
  editors: Set<string>;
  dirty: boolean;
  dirtySince: number;
  timer: ReturnType<typeof setTimeout> | undefined;
  storing: Promise<boolean>;
  failed: boolean;
  valid: boolean;
  size: number;
  full: boolean;
  colors: Map<string, string>;
  /** Which connection each browser's presence belongs to. */
  clients: Map<number, Connection>;
};

/** Ends a hook without Hocuspocus printing an error. */
const refuse = () => Promise.reject({ code: 4403, reason: "permission-denied" });

/** What an edit would change. Undefined, when invalid, counts as always changed. */
function fingerprintOf(document: Document): string | undefined {
  const content = readDocument(document);
  // Adding or removing a comment's mark isn't an edit.
  return content && JSON.stringify([readTitle(document), withoutCommentMarks(content)]);
}

export class CollaborationServer {
  private readonly server: Server<Context>;
  private readonly drafts = new WeakMap<Document, OpenDraft>();
  private readonly limits: Limits;
  private readonly rateLimiter = new RateLimiter();
  private listener: postgres.Sql | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private stopping = false;
  private heard = true;
  /** Counts access changes. A connection checked before the latest one is checked again. */
  private changes = 0;
  /** While access is being rechecked, edits wait. */
  private gate: Promise<void> | undefined;

  constructor(options: { host: string; port: number; limits?: Partial<Limits> }) {
    this.limits = { ...limits, ...options.limits };
    this.server = new Server<Context>({
      address: options.host,
      port: options.port,
      quiet: true,
      stopOnSignals: false,
      authenticationTimeout: 15_000,
      maxPendingDocuments: 2,
      websocketOptions: { maxPayload: this.limits.maxMessageBytes },
      onUpgrade: async ({ request, socket }) => {
        if (request.headers.origin === new URL(appUrl("/")).origin && !this.stopping) return;
        socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
        return Promise.reject();
      },
      onRequest: ({ request, response }) => this.answer(request, response),
      onAuthenticate: ({ token, documentName }) => this.authenticate(token, documentName),
      onLoadDocument: ({ document, context }) => this.load(document, context),
      connected: async ({ connection, context }) => this.welcome(connection, context),
      beforeSync: ({ connection, document, context }) =>
        this.requireCurrent(connection, document, context),
      beforeHandleAwareness: async ({ connection, document, context, states, removedClients }) => {
        if (!connection || !context) return;
        await this.requireCurrent(connection, document, context);
        this.checkPresence(connection, document, context, states, removedClients);
      },
      onStateless: async ({ connection, document, payload }) => {
        // Messages are handled in order, so everything sent before this has been received.
        if (payload.length > 100) return;
        if (payload.startsWith(STORE_REQUEST)) await this.store(document);
        this.send(connection, { type: "received", request: payload });
      },
      onChange: async ({ document, connection, update }) => {
        const userId = connection?.context.session?.actor.userId;
        this.changed(document as Document, userId, update.length);
      },
      beforeUnloadDocument: async ({ document }) => {
        // Kept in memory until it is stored. Storing is retried.
        if (!(await this.store(document))) return Promise.reject();
      },
    });
  }

  get port(): number {
    return this.server.address.port;
  }

  async start(): Promise<void> {
    await this.listen();
    this.timer = setInterval(() => void this.tick(), this.limits.recheckMs);
    await this.server.listen();
  }

  /** Stores everything, then closes. */
  async stop(): Promise<void> {
    this.stopping = true;
    clearInterval(this.timer);
    const deadline = Date.now() + 10_000;
    while (!(await this.storeAll()) && Date.now() < deadline) {
      await delay(500);
    }
    await this.listener?.end({ timeout: 1 });
    await Promise.race([this.server.destroy(), delay(3_000)]);
    this.server.httpServer.closeAllConnections();
  }

  // Access.

  /** Every refusal looks the same. */
  private async authenticate(token: string, documentName: string): Promise<Context> {
    const claims = readLiveToken("connect", token);
    if (!claims || this.stopping || claims.schemaVersion !== SCHEMA_VERSION) return refuse();
    if (documentName !== liveDocumentName(claims.pageId, claims.generation)) return refuse();

    const key = { pageId: claims.pageId, generation: claims.generation };
    const actor = {
      userId: claims.userId,
      sessionId: claims.sessionId,
      requestId: randomUUID(),
    };
    const open = this.connections().filter(
      ({ context }) => context.session?.actor.userId === actor.userId,
    );
    if (open.length >= this.limits.maxConnectionsPerUser) return refuse();
    // 30 new connections a minute per person (Phase 17 D11). A refusal looks like any other.
    try {
      enforceLimit("live-connection", { userId: actor.userId }, this.rateLimiter);
    } catch (error) {
      if (error instanceof RateLimitedError) return refuse();
      throw error;
    }

    const checkedAt = this.changes;
    const user = await this.check(actor, key);
    return user ? { session: { actor, key, name: user.name, checkedAt } } : refuse();
  }

  /** The person, if they may edit now. A check that fails counts as a refusal. */
  private async check(actor: Actor, key: DraftKey) {
    try {
      return await requireLiveAccess(getDatabase(), actor, key);
    } catch (error) {
      if ((error as { name?: string }).name !== "AppError") {
        logger.error("Access check failed", { requestId: actor.requestId, error });
      }
      return undefined;
    }
  }

  /** Nothing is read or changed by a connection not checked since the latest access change. */
  private async requireCurrent(
    connection: Connection,
    document: Document,
    context: Context,
  ): Promise<void> {
    const { session } = context;
    if (!session) return refuse();
    while (this.gate || session.checkedAt !== this.changes) {
      await this.gate;
      if (session.checkedAt === this.changes) continue;
      const checkedAt = this.changes;
      if (!(await this.check(session.actor, session.key))) {
        this.close(connection);
        return refuse();
      }
      session.checkedAt = checkedAt;
    }
    if (this.stopping || document.isDestroyed || !document.hasConnection(connection)) {
      return refuse();
    }
  }

  private async listen(): Promise<void> {
    const client = createDedicatedClient();
    const previous = this.listener;
    this.listener = client;
    await client.listen(
      ACCESS_CHANNEL,
      (payload) => {
        this.heard = true;
        if (payload !== PING) this.accessChanged();
      },
      // Also after reconnecting, when notices may have been missed.
      () => this.accessChanged(),
    );
    await previous?.end({ timeout: 1 }).catch(() => {});
  }

  private accessChanged(): void {
    this.changes += 1;
    this.gate ??= this.recheckUntilCurrent().finally(() => {
      this.gate = undefined;
    });
  }

  private async recheckUntilCurrent(): Promise<void> {
    let seen: number;
    do {
      seen = this.changes;
      await this.recheck();
    } while (seen !== this.changes);
  }

  /** Checks every connection, once per person, session and document. */
  private async recheck(): Promise<void> {
    const checkedAt = this.changes;
    const groups = new Map<string, Connection<Context>[]>();
    for (const connection of this.connections()) {
      const { actor } = connection.context.session!;
      const id = `${actor.sessionId}.${connection.document.name}`;
      groups.set(id, [...(groups.get(id) ?? []), connection]);
    }
    const waiting = [...groups.values()];
    const work = async () => {
      for (let group = waiting.pop(); group; group = waiting.pop()) {
        const session = group[0].context.session!;
        const allowed = Boolean(await this.check(session.actor, session.key));
        for (const connection of group) {
          if (allowed) connection.context.session!.checkedAt = checkedAt;
          else this.close(connection);
        }
      }
    };
    await Promise.all(Array.from({ length: 5 }, work));
  }

  /** Catches missed notices and expired sessions, and that listening still works. */
  private async tick(): Promise<void> {
    if (this.stopping) return;
    await this.recheck();
    try {
      if (!this.heard) {
        logger.error("Listening for access changes stopped");
        await this.listen();
      }
      this.heard = false;
      await getDatabase().execute(sql`select pg_notify(${ACCESS_CHANNEL}, ${PING})`);
    } catch (error) {
      logger.error("Listening for access changes failed", { error });
    }
  }

  private connections(): Connection<Context>[] {
    return [...this.server.hocuspocus.documents.values()].flatMap(
      (document) => document.getConnections() as Connection<Context>[],
    );
  }

  /** Closes the socket too, so the browser asks for a new token and learns why. */
  private close(connection: Connection): void {
    connection.close({ code: 4403, reason: "permission-denied" });
    connection.webSocket.close(4403, "permission-denied");
  }

  // Presence.

  private identity(document: Document, session: Session): LiveEditor {
    const draft = this.drafts.get(document)!;
    const { userId, sessionId } = session.actor;
    let color = draft.colors.get(sessionId);
    if (!color) {
      // Colors of sessions that left are free again.
      const here = new Set(
        (document.getConnections() as Connection<Context>[]).map(
          ({ context }) => context.session?.actor.sessionId,
        ),
      );
      for (const id of draft.colors.keys()) if (!here.has(id)) draft.colors.delete(id);
      color = pickColor(draft.colors.values());
      draft.colors.set(sessionId, color);
    }
    return { id: userId, name: session.name, initials: initialsOf(session.name), color };
  }

  private welcome(connection: Connection, { session }: Context): void {
    const draft = this.drafts.get(connection.document);
    if (!session || !draft) return;
    this.send(connection, { type: "you", editor: this.identity(connection.document, session) });
    if (!draft.valid) this.send(connection, { type: "stored", valid: false });
    if (draft.full) this.makeFull(connection);
  }

  /** A browser may say where its own cursor is. Who it is comes from the session. */
  private checkPresence(
    connection: Connection,
    document: Document,
    { session }: Context,
    states: Map<number, Record<string, unknown>>,
    removed: Set<number>,
  ): void {
    const draft = this.drafts.get(document);
    const ownsOrTakes = (clientId: number) => {
      const owner = draft?.clients.get(clientId);
      if (owner === connection) return true;
      // The same browser may reconnect before its old connection is noticed to be gone.
      const ownerSession = (owner?.context as Context | undefined)?.session?.actor.sessionId;
      const free =
        !owner || !document.hasConnection(owner) || ownerSession === session?.actor.sessionId;
      if (!free || !draft || [...draft.clients.values()].includes(connection)) return false;
      draft.clients.set(clientId, connection);
      return true;
    };
    for (const [clientId, state] of states) {
      if (!session || !ownsOrTakes(clientId)) {
        states.delete(clientId);
        continue;
      }
      const cursor = state.cursor ?? null;
      const small = JSON.stringify(cursor).length <= this.limits.maxCursorLength;
      states.set(clientId, {
        user: this.identity(document, session),
        cursor: small ? cursor : null,
        canvas: readCanvasPresence(state.canvas),
      });
    }
    for (const clientId of removed) {
      if (draft?.clients.get(clientId) === connection) draft.clients.delete(clientId);
      else removed.delete(clientId);
    }
  }

  // Storing.

  private async load(document: Document, { session }: Context): Promise<void> {
    if (!session) return refuse();
    let loaded;
    try {
      loaded = await loadLiveDraft(getDatabase(), session.key, document);
    } catch (error) {
      logger.error("Loading a draft failed", { error });
    }
    if (!loaded) return refuse();
    const fingerprint = fingerprintOf(document);
    this.drafts.set(document, {
      key: session.key,
      ...loaded,
      fingerprint,
      editors: new Set(),
      dirty: false,
      dirtySince: 0,
      timer: undefined,
      storing: Promise.resolve(true),
      failed: false,
      valid: fingerprint !== undefined,
      size: 0,
      full: false,
      colors: new Map(),
      clients: new Map(),
    });
  }

  private changed(document: Document, userId: string | undefined, bytes: number): void {
    const draft = this.drafts.get(document);
    if (!draft) return;
    if (userId) draft.editors.add(userId);
    if (!draft.dirty) draft.dirtySince = Date.now();
    draft.dirty = true;
    draft.size += bytes;
    const waited = Date.now() - draft.dirtySince;
    const urgent = draft.size > this.limits.maxStateBytes && !draft.full;
    const wait = urgent
      ? 0
      : Math.min(this.limits.storeDelayMs, Math.max(0, this.limits.storeMaxDelayMs - waited));
    // A failed store has its own retry.
    if (!draft.failed) this.schedule(document, draft, wait);
  }

  private schedule(document: Document, draft: OpenDraft, wait: number): void {
    clearTimeout(draft.timer);
    draft.timer = setTimeout(() => void this.store(document), wait);
  }

  /** Stores what is new, one at a time for each document. False if it couldn't be stored. */
  private store(document: Document): Promise<boolean> {
    const draft = this.drafts.get(document);
    if (!draft) return Promise.resolve(true);
    draft.storing = draft.storing.then(() => this.storeNow(document, draft));
    return draft.storing;
  }

  private async storeNow(document: Document, draft: OpenDraft): Promise<boolean> {
    if (!draft.dirty) return true;
    clearTimeout(draft.timer);
    draft.dirty = false;
    const editors = [...draft.editors];
    draft.editors.clear();
    const wasFailed = draft.failed;
    const wasValid = draft.valid;
    try {
      // Opening a page, or an editor tidying it, makes nobody a contributor.
      const fingerprint = fingerprintOf(document);
      const real = fingerprint === undefined || fingerprint !== draft.fingerprint;
      const stored = await storeLiveDraft(
        getDatabase(),
        draft.key,
        document,
        { stateVersion: draft.stateVersion, title: draft.title },
        real ? editors : [],
      );
      Object.assign(draft, { ...stored, fingerprint, failed: false });
    } catch (error) {
      logger.error("Storing a draft failed", { error });
      draft.dirty = true;
      draft.failed = true;
      for (const editor of editors) draft.editors.add(editor);
      this.broadcast(document, { type: "not-stored" });
      if (!this.stopping) this.schedule(document, draft, this.limits.storeRetryMs);
      return false;
    }
    if (wasFailed || wasValid !== draft.valid) {
      this.broadcast(document, { type: "stored", valid: draft.valid });
    }
    if (draft.size > this.limits.maxStateBytes && !draft.full) {
      draft.full = true;
      for (const connection of document.getConnections()) this.makeFull(connection);
    }
    // Kept only because it couldn't be stored before.
    if (wasFailed) void this.server.hocuspocus.unloadDocument(document);
    return true;
  }

  private async storeAll(pageId?: string): Promise<boolean> {
    const open = [...this.server.hocuspocus.documents.values()].filter(
      (document) => !pageId || this.drafts.get(document)?.key.pageId === pageId,
    );
    const results = await Promise.all(open.map((document) => this.store(document)));
    return results.every(Boolean);
  }

  private makeFull(connection: Connection): void {
    connection.readOnly = true;
    this.send(connection, { type: "full" });
  }

  private send(connection: Connection, message: LiveMessage): void {
    connection.sendStateless(JSON.stringify(message));
  }

  private broadcast(document: Document, message: LiveMessage): void {
    document.broadcastStateless(JSON.stringify(message));
  }

  // HTTP.

  private async answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const reply = (status: number, text: string) => {
      response.writeHead(status, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ status: text }));
    };
    if (request.method === "GET" && request.url === "/health") {
      reply(200, "ok");
    } else if (request.method === "POST" && request.url === "/internal/store") {
      const claims = readLiveToken("store", /^Bearer (\S+)$/.exec(request.headers.authorization ?? "")?.[1] ?? "");
      if (!claims) reply(404, "not found");
      else if (await this.storeAll(claims.pageId)) reply(200, "ok");
      else reply(503, "not stored");
    } else {
      reply(404, "not found");
    }
    // Hocuspocus answers the request itself unless this hook rejects with no error.
    return Promise.reject();
  }
}
