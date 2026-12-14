import { randomUUID } from "node:crypto";

import { and, eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";

import { takeInstanceLock } from "@/collaboration-server/instance-lock";
import type { CollaborationServer } from "@/collaboration-server/server";
import { getEnv } from "@/config/env";
import { getDatabase } from "@/db";
import { auditEvents, discardedDrafts, pageDrafts, pageVersions } from "@/db/schema";
import { isCollaborationHealthy } from "@/infrastructure/health/check-health";
import { getLiveToken } from "@/modules/collaboration/live-access";
import { CONTENT_FIELD, TITLE_FIELD, type LiveEditor } from "@/modules/collaboration/live-protocol";
import { createLiveToken } from "@/modules/collaboration/live-tokens";
import { storeOpenDraft } from "@/modules/collaboration/store-open-draft";
import {
  deleteOldDiscardedDrafts,
  discardDraft,
  listDiscardedDrafts,
  previewDiscard,
  recoverDraft,
} from "@/modules/pages/discarded-drafts";
import { SCHEMA_VERSION } from "@/modules/pages/schema-version";
import { createPage, publishPage } from "@/modules/pages/pages";
import { purgePage, restorePage, trashPage } from "@/modules/pages/trash";
import type { Actor } from "@/modules/permissions/authorize";

import { ownerDb } from "../../helpers/owner-database";
import { actorFor, auditOf, createUser } from "../../helpers/accounts";
import { connect, LiveClient, startServer, stopAll } from "../../helpers/live";
import { draftRow, edit, key, makePage, pageRow, publish } from "../../helpers/pages";
import { createSbuRow, createSpaceRow, grant } from "../../helpers/spaces";

const db = () => getDatabase();
const conflict = { code: "conflict" };

type User = Awaited<ReturnType<typeof createUser>>;
let server: CollaborationServer;
let editorUser: User;
let editor: Actor;
let otherUser: User;
let other: Actor;
let reader: Actor;
let spaceId: string;
let pageId: string;
let slug: string;

beforeEach(async () => {
  editorUser = await createUser({ name: "Ed Editor" });
  otherUser = await createUser({ name: "Eve Else" });
  const readerUser = await createUser();
  [editor, other, reader] = [
    await actorFor(editorUser),
    await actorFor(otherUser),
    await actorFor(readerUser),
  ];
  spaceId = (await createSpaceRow((await createSbuRow([], [editorUser])).id)).id;
  await grant(spaceId, { type: "user", id: otherUser.id }, "space.edit");
  await grant(spaceId, { type: "user", id: readerUser.id }, "space.view");
  ({ id: pageId, slug } = await makePage(editor, spaceId, { title: "Plan" }));
  server = await startServer();
});

afterEach(async () => {
  vi.restoreAllMocks();
  await stopAll();
});

const open = async (actor: Actor) => (await connect(server, actor, pageId)).synced();
const draftText = async () => JSON.stringify((await draftRow(pageId)).content);
const stored = (value: string) =>
  vi.waitFor(async () => expect(await draftText()).toContain(value), 5_000);

/** Points the web process's calls at this test's server. */
function reachable(port = server.port) {
  vi.spyOn(getEnv(), "COLLAB_INTERNAL_URL", "get").mockReturnValue(`http://127.0.0.1:${port}`);
}
beforeEach(() => {
  // So it can be spied on as a property.
  const env = getEnv() as Record<string, unknown>;
  const value = env.COLLAB_INTERNAL_URL;
  Object.defineProperty(env, "COLLAB_INTERNAL_URL", { configurable: true, get: () => value });
});

describe("connecting", () => {
  it("answers health and nothing else over HTTP", async () => {
    const address = `http://127.0.0.1:${server.port}`;
    expect(await isCollaborationHealthy(address)).toBe(true);
    for (const path of ["/other", "/internal/store", "/health/x"]) {
      expect((await fetch(`${address}${path}`)).status).toBe(404);
    }
    expect((await fetch(`${address}/health`, { method: "POST" })).status).toBe(404);
  });

  it("refuses internal calls without the right token", async () => {
    const { token } = await getLiveToken(db(), editor, { pageId, schemaVersion: SCHEMA_VERSION });
    for (const authorization of ["", "Bearer x", `Bearer ${token}`]) {
      const response = await fetch(`http://127.0.0.1:${server.port}/internal/store`, {
        method: "POST",
        headers: { authorization },
      });
      expect(response.status).toBe(404);
    }
  });

  it("refuses wrong tokens, names and schema versions, all the same way", async () => {
    const { token, documentName } = await getLiveToken(db(), editor, { pageId, schemaVersion: SCHEMA_VERSION });
    const second = await makePage(editor, spaceId);
    const claims = {
      use: "connect" as const,
      pageId,
      generation: 1,
      schemaVersion: SCHEMA_VERSION,
      userId: editor.userId,
      sessionId: editor.sessionId,
    };
    const readers = { ...claims, userId: reader.userId, sessionId: reader.sessionId };
    const missing = randomUUID();
    const attempts: [string, string][] = [
      ["unused", documentName],
      [createLiveToken({ use: "store", pageId }), documentName],
      [token, `${second.id}.1`],
      [token, "phase-0-test"],
      [createLiveToken({ ...claims, generation: 2 }), `${pageId}.2`],
      [createLiveToken({ ...claims, schemaVersion: 1 }), documentName],
      [createLiveToken({ ...claims, sessionId: randomUUID() }), documentName],
      [createLiveToken({ ...claims, userId: other.userId }), documentName],
      [createLiveToken(readers), documentName],
      [createLiveToken({ ...claims, pageId: missing }), `${missing}.1`],
    ];
    const reasons = new Set<string>();
    for (const [wrong, name] of attempts) {
      const client = await connect(server, editor, pageId, { token: wrong, documentName: name });
      client.provider.on("authenticationFailed", ({ reason }: { reason: string }) => reasons.add(reason));
      expect(await client.outcome()).toBe("refused");
      expect(client.document.store.clients.size).toBe(0);
    }
    expect([...reasons]).toEqual(["permission-denied"]);
  });

  it.each(["http://evil.example", "null", ""])("refuses the origin %j", async (origin) => {
    const { token, documentName } = await getLiveToken(db(), editor, { pageId, schemaVersion: SCHEMA_VERSION });
    const client = new LiveClient(server.port, documentName, async () => token, { origin });
    expect(await client.outcome()).toBe("closed");
  });

  it("limits connections for each person", async () => {
    await stopAll();
    server = await startServer({ maxConnectionsPerUser: 2 });
    await open(editor);
    await open(editor);
    expect(await (await connect(server, editor, pageId)).outcome()).toBe("refused");
    expect(await (await connect(server, other, pageId)).outcome()).toBe("synced");
  });

  it("lets one process run at a time", async () => {
    const lock = await takeInstanceLock(() => {}, 0);
    await expect(takeInstanceLock(() => {}, 300)).rejects.toThrow("Another collaboration process");
    const next = takeInstanceLock(() => {}, 5_000);
    await lock.release();
    await (await next).release();
  });
});

describe("editing together", () => {
  it("merges two people's changes to text and title", async () => {
    const [first, second] = [await open(editor), await open(other)];
    first.type("from one");
    second.type("from two");
    first.document.getText(TITLE_FIELD).insert(0, "My ");
    second.document.getText(TITLE_FIELD).insert(4, " B");
    await vi.waitFor(() => {
      expect(first.json).toMatch(/from one.*from two|from two.*from one/);
      expect(second.json).toBe(first.json);
      expect(second.document.getText(TITLE_FIELD).toString()).toBe("My Plan B");
    }, 5_000);
    await stored("from one");
    await stored("from two");
    const draft = await draftRow(pageId);
    expect(draft.title).toBe("My Plan B");
    expect([...draft.editorUserIds].sort()).toEqual([editorUser.id, otherUser.id].sort());
    // Readers still see what was published.
    expect((await pageRow(pageId)).title).toBe("Plan");
  });

  it("merges what was typed while offline once, whatever was typed meanwhile", async () => {
    const [away, here] = [await open(editor), await open(other)];
    away.provider.disconnect();
    away.type("offline words");
    here.type("online words");
    await here.sent();
    void away.provider.connect();
    await vi.waitFor(() => {
      expect(here.json.match(/offline words/g)).toHaveLength(1);
      expect(away.json).toBe(here.json);
    }, 8_000);
  });

  it("converts an old draft once, even when opened twice together", async () => {
    const { id } = await createPage(db(), editor, { spaceId, parentId: null, title: "Fresh" });
    const content = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "only once" }] }] };
    await db().update(pageDrafts).set({ content, state: null, stateVersion: 0 }).where(eq(pageDrafts.pageId, id));
    const second = await startServer();
    const clients = await Promise.all(
      [server, server, second, second].map(async (on) =>
        (await connect(on, editor, id)).synced(),
      ),
    );
    for (const client of clients) expect(client.json.match(/only once/g)).toHaveLength(1);
    // Histories match, so merging them adds nothing.
    Y.applyUpdate(clients[0].document, Y.encodeStateAsUpdate(clients[2].document));
    expect(clients[0].json.match(/only once/g)).toHaveLength(1);
    expect((await draftRow(id)).stateVersion).toBe(1);
  });

  it("keeps both when two processes store the same draft", async () => {
    const second = await startServer();
    const [first, late] = [await open(editor), await (await connect(second, other, pageId)).synced()];
    first.type("process one");
    await stored("process one");
    late.type("process two");
    await stored("process two");
    expect(await draftText()).toContain("process one");
  });

  it("counts nobody who only opened the page", async () => {
    await edit(editor, pageId, "x");
    await publish(editor, pageId);
    const client = await open(other);
    const { stateVersion } = await draftRow(pageId);
    // Changes nothing that would be published.
    client.document.getText(TITLE_FIELD).insert(0, "a");
    client.document.getText(TITLE_FIELD).delete(0, 1);
    await client.sent();
    client.destroy();
    await vi.waitFor(async () => expect((await draftRow(pageId)).stateVersion).toBeGreaterThan(stateVersion), 5_000);
    expect((await draftRow(pageId)).editorUserIds).toEqual([]);
  });

  it("counts nobody who only marked a comment's text (C1)", async () => {
    await edit(editor, pageId, "comment here");
    await publish(editor, pageId);
    const client = await open(other);
    const { stateVersion } = await draftRow(pageId);
    const text = (client.document.getXmlFragment(CONTENT_FIELD).get(0) as Y.XmlElement).firstChild as Y.XmlText;
    text.format(0, 7, { comment: { threadId: randomUUID() } });
    await client.sent();
    client.destroy();
    await vi.waitFor(async () => expect((await draftRow(pageId)).stateVersion).toBeGreaterThan(stateVersion), 5_000);
    const draft = await draftRow(pageId);
    expect(JSON.stringify(draft.content)).toContain('"type":"comment"');
    expect(draft.editorUserIds).toEqual([]);
  });

  it("keeps twelve editors identical", async () => {
    const people = [editor, other];
    for (let count = 2; count < 12; count += 1) {
      const user = await createUser({ name: `Person ${count}` });
      await grant(spaceId, { type: "user", id: user.id }, "space.edit");
      people.push(await actorFor(user));
    }
    const clients = await Promise.all(people.map(open));
    const delays: number[] = [];
    for (let round = 0; round < 5; round += 1) {
      const start = performance.now();
      clients.forEach((client, index) => client.type(`round ${round} person ${index}.`));
      await vi.waitFor(
        () => {
          for (const client of clients) {
            expect(client.json.match(new RegExp(`round ${round} `, "g"))).toHaveLength(12);
            expect(client.json).toBe(clients[0].json);
          }
        },
        { timeout: 8_000, interval: 5 },
      );
      delays.push(performance.now() - start);
    }
    console.log(`12 editors: all identical after ${delays.map(Math.round).join(", ")} ms`);
    const colors = clients.map(
      (client) => (client.messages.find(({ type }) => type === "you") as { editor: LiveEditor }).editor.color,
    );
    expect(new Set(colors).size).toBe(12);
    await stored("round 4 person 11.");
    expect((await draftRow(pageId)).editorUserIds).toHaveLength(12);
  });
});

describe("presence", () => {
  const stateOf = (client: LiveClient, clientId: number) =>
    client.provider.awareness!.getStates().get(clientId) as { user: LiveEditor; extra?: unknown; cursor: unknown } | undefined;

  it("shows who the session says, whatever the browser claims", async () => {
    const [liar, watcher] = [await open(editor), await open(other)];
    liar.provider.awareness!.setLocalState({
      user: { id: otherUser.id, name: "Someone Important", initials: "XX", color: "red" },
      cursor: { anchor: 1, head: 1 },
      extra: "x".repeat(100),
    });
    await vi.waitFor(() => {
      const seen = stateOf(watcher, liar.document.clientID);
      expect(seen?.user).toMatchObject({ id: editorUser.id, name: "Ed Editor", initials: "EE" });
      expect(seen?.cursor).toEqual({ anchor: 1, head: 1 });
      expect(seen?.extra).toBeUndefined();
    });
  });

  it("passes on what is selected in a drawing, and drops anything else (3.12)", async () => {
    const [drawer, watcher] = [await open(editor), await open(other)];
    const canvasOf = () => (stateOf(watcher, drawer.document.clientID) as { canvas?: unknown } | undefined)?.canvas;
    drawer.provider.awareness!.setLocalState({ cursor: null, canvas: { id: "c1", selected: ["s1", "s2"] } });
    await vi.waitFor(() => expect(canvasOf()).toEqual({ id: "c1", selected: ["s1", "s2"] }));
    for (const canvas of [{ id: "c1", selected: [], extra: "<b>" }, { id: "not an id!", selected: [] }, "c1"]) {
      drawer.provider.awareness!.setLocalState({ cursor: null, canvas: { id: "c1", selected: ["s1"] } });
      await vi.waitFor(() => expect(canvasOf()).toEqual({ id: "c1", selected: ["s1"] }));
      drawer.provider.awareness!.setLocalState({ cursor: null, canvas });
      await vi.waitFor(() => expect(canvasOf()).toBeNull());
    }
  });

  it("can't change or remove another connection's", async () => {
    const [victim, attacker, watcher] = [await open(editor), await open(other), await open(other)];
    victim.provider.awareness!.setLocalState({ cursor: null });
    const id = victim.document.clientID;
    await vi.waitFor(() => expect(stateOf(watcher, id)).toBeDefined());
    const { awareness } = attacker.provider;
    const clock = awareness!.meta.get(id)!.clock;
    for (const state of [null, { cursor: { anchor: 9 } }]) {
      if (state) awareness!.states.set(id, state);
      else awareness!.states.delete(id);
      awareness!.meta.set(id, { clock: clock + 5, lastUpdated: Date.now() });
      awareness!.emit("update", [{ added: [], updated: [id], removed: [] }, "forged"]);
      await attacker.sent();
    }
    await watcher.sent();
    expect(stateOf(watcher, id)).toMatchObject({ user: { id: editorUser.id }, cursor: null });
  });

  it("disappears when someone leaves", async () => {
    const [leaver, watcher] = [await open(editor), await open(other)];
    leaver.provider.awareness!.setLocalState({ cursor: null });
    const id = leaver.document.clientID;
    await vi.waitFor(() => expect(stateOf(watcher, id)).toBeDefined());
    leaver.destroy();
    await vi.waitFor(() => expect(stateOf(watcher, id)).toBeUndefined());
  });

  it("tells people with the same initials apart by color", async () => {
    const [first, second] = [await open(editor), await open(await actorFor(await (async () => {
      const twin = await createUser({ name: "Ella Example" });
      await grant(spaceId, { type: "user", id: twin.id }, "space.edit");
      return twin;
    })()))];
    const you = async (client: LiveClient) =>
      ((await client.message(({ type }) => type === "you")) as { editor: LiveEditor }).editor;
    const [a, b] = [await you(first), await you(second)];
    expect(a.initials).toBe(b.initials);
    expect(a.color).not.toBe(b.color);
    // The same person in another tab keeps theirs.
    expect((await you(await open(editor))).color).toBe(a.color);
  });
});

describe("storing", () => {
  it("stores when the last editor leaves", async () => {
    await stopAll();
    server = await startServer({ storeDelayMs: 60_000, storeMaxDelayMs: 60_000 });
    const client = await open(editor);
    client.type("last words");
    await client.sent();
    expect(await draftText()).not.toContain("last words");
    client.destroy();
    await stored("last words");
  });

  it("stores on shutdown, and a new process carries on", async () => {
    await stopAll();
    server = await startServer({ storeDelayMs: 60_000, storeMaxDelayMs: 60_000 });
    const client = await open(editor);
    client.type("before the end");
    await client.sent();
    await server.stop();
    expect(await draftText()).toContain("before the end");
    server = await startServer();
    expect((await open(other)).json).toContain("before the end");
  });

  it("keeps and retries what can't be stored, tells editors, and logs no content", async () => {
    const logged: string[] = [];
    for (const method of ["error", "log", "warn"] as const) {
      vi.spyOn(console, method).mockImplementation((...values: unknown[]) => {
        logged.push(values.map((value) => (value instanceof Error ? `${value.message} ${value.stack}` : String(value))).join(" "));
      });
    }
    await ownerDb().execute(sql`create function refuse_store() returns trigger language plpgsql as $$ begin raise exception 'no storing: %', new.title; end $$`);
    await ownerDb().execute(sql`create trigger refuse_store before update on page_drafts for each row execute function refuse_store()`);
    const client = await open(editor).catch(() => undefined);
    try {
      expect(client).toBeUndefined();
    } finally {
      await ownerDb().execute(sql`drop trigger refuse_store on page_drafts`);
    }
    const working = await open(editor);
    await ownerDb().execute(sql`create trigger refuse_store before update on page_drafts for each row execute function refuse_store()`);
    try {
      working.document.getText(TITLE_FIELD).insert(0, "TOPSECRET ");
      working.type("SECRETWORDS");
      await working.message(({ type }) => type === "not-stored");
      working.destroy();
      await new Promise((resolve) => setTimeout(resolve, 300));
      // Still in memory with nobody connected.
      expect((await open(other)).json).toContain("SECRETWORDS");
    } finally {
      await ownerDb().execute(sql`drop trigger refuse_store on page_drafts`);
      await ownerDb().execute(sql`drop function refuse_store()`);
    }
    await stored("SECRETWORDS");
    expect((await draftRow(pageId)).editorUserIds).toEqual([editorUser.id]);
    expect(logged.join("\n")).toContain("Storing a draft failed");
    expect(logged.join("\n")).not.toMatch(/SECRET|no storing/);
  }, 20_000);

  it("keeps invalid content out of what can be published, and accepts the repair", async () => {
    reachable();
    const client = await open(editor);
    const bad = new Y.XmlElement("script");
    client.document.getXmlFragment(CONTENT_FIELD).insert(0, [bad]);
    await client.message((message) => message.type === "stored" && !message.valid);
    expect((await draftRow(pageId)).content).toBeNull();
    await expect(publishPage(db(), editor, { pageId, note: null, key: key() })).rejects.toMatchObject({
      code: "validation_failed",
    });
    client.document.getXmlFragment(CONTENT_FIELD).delete(0, 1);
    client.type("repaired");
    await client.message((message) => message.type === "stored" && message.valid);
    await stored("repaired");
    await publishPage(db(), editor, { pageId, note: null, key: key() });
  });

  it("stops editing a draft that is too large, which can then be discarded", async () => {
    await stopAll();
    server = await startServer({ maxStateBytes: 20_000 });
    const [client, second] = [await open(editor), await open(other)];
    client.type("x".repeat(30_000));
    await client.message(({ type }) => type === "full");
    second.type("too late");
    await second.sent();
    expect(client.json).not.toContain("too late");
    await discardDraft(db(), editor, { pageId, confirmedUserIds: [editorUser.id] });
    const fresh = await open(editor);
    fresh.type("works again");
    await stored("works again");
  });

  it("refuses a message that is too large", async () => {
    await stopAll();
    server = await startServer({ maxMessageBytes: 10_000 });
    const client = await open(editor);
    client.type("x".repeat(20_000));
    await client.wasClosed();
    expect(await draftText()).not.toContain("xxx");
  });
});

describe("publishing", () => {
  it("includes everything received, and leaves later edits in the draft", async () => {
    await stopAll();
    server = await startServer({ storeDelayMs: 60_000, storeMaxDelayMs: 60_000 });
    reachable();
    const [first, second] = [await open(editor), await open(other)];
    first.type("now");
    second.type("also now");
    await Promise.all([first.sent(), second.sent()]);
    await storeOpenDraft(db(), editor, pageId);
    second.type("later");
    await second.sent();
    const input = { pageId, note: null, key: key() };
    await Promise.all([1, 2].map(() => publishPage(db(), editor, input)));
    const versions = await db()
      .select()
      .from(pageVersions)
      .where(eq(pageVersions.pageId, pageId))
      .orderBy(pageVersions.number);
    expect(versions).toHaveLength(2);
    expect(JSON.stringify(versions[1].content)).toMatch(/"now".*"also now"|"also now".*"now"/);
    expect(JSON.stringify(versions[1].content)).not.toContain("later");
    expect([...versions[1].contributorUserIds].sort()).toEqual([editorUser.id, otherUser.id].sort());
    await storeOpenDraft(db(), editor, pageId);
    const draft = await draftRow(pageId);
    expect(JSON.stringify(draft.content)).toContain("later");
    expect(draft.editorUserIds).toEqual([otherUser.id]);
  });

  it("is refused while the collaboration process can't be reached, or can't store", async () => {
    reachable(1);
    await expect(storeOpenDraft(db(), editor, pageId)).rejects.toMatchObject({ code: "unavailable" });
    await expect(storeOpenDraft(db(), reader, pageId)).rejects.toMatchObject({ code: "forbidden" });
  });
});

describe("discarding", () => {
  beforeEach(() => reachable());

  it("returns to the published version, closes the old draft and keeps it", async () => {
    await edit(editor, pageId, "published words");
    await publish(editor, pageId);
    const [first, second] = [await open(editor), await open(other)];
    first.type("mine to lose");
    second.type("theirs to lose");
    second.document.getText(TITLE_FIELD).insert(0, "Renamed ");
    await Promise.all([first.sent(), second.sent()]);
    await storeOpenDraft(db(), editor, pageId);

    const losing = await previewDiscard(db(), editor, pageId);
    expect(losing.map(({ name }) => name)).toEqual(["Ed Editor", "Eve Else"]);
    await expect(
      discardDraft(db(), editor, { pageId, confirmedUserIds: [editorUser.id] }),
    ).rejects.toMatchObject(conflict);
    await discardDraft(db(), editor, { pageId, confirmedUserIds: losing.map(({ id }) => id) });
    await Promise.all([first.wasClosed(), second.wasClosed()]);

    const draft = await draftRow(pageId);
    expect(draft).toMatchObject({ generation: 2, title: "Plan", editorUserIds: [] });
    expect(JSON.stringify(draft.content)).toContain("published words");
    expect(JSON.stringify(draft.content)).not.toContain("to lose");
    expect(await auditOf(pageId)).toContain("pages.draft-discarded");

    // A browser still holding the old text can't merge it back.
    const stale = await connect(server, editor, pageId, {
      document: first.document,
      documentName: `${pageId}.1`,
    });
    expect(await stale.outcome()).toBe("refused");
    const fresh = await open(editor);
    expect(fresh.json).not.toContain("to lose");

    const listed = await listDiscardedDrafts(db(), other, { spaceId, slug });
    expect(listed.drafts).toMatchObject([{ title: "Renamed Plan", discardedBy: "Ed Editor" }]);
    expect([...listed.drafts[0].editors].sort()).toEqual(["Ed Editor", "Eve Else"]);
    const { shown } = await listDiscardedDrafts(db(), other, { spaceId, slug, showId: listed.drafts[0].id });
    expect(JSON.stringify(shown)).toContain("theirs to lose");
  });

  it("adds edits accepted but not yet stored to the kept copy", async () => {
    await stopAll();
    server = await startServer({ storeDelayMs: 60_000, storeMaxDelayMs: 60_000 });
    reachable();
    const client = await open(editor);
    client.type("early");
    await client.sent();
    await storeOpenDraft(db(), editor, pageId);
    client.type("late");
    await client.sent();
    await discardDraft(db(), editor, { pageId, confirmedUserIds: [editorUser.id] });
    await client.wasClosed();
    await vi.waitFor(async () => {
      const [kept] = await db().select().from(discardedDrafts).where(eq(discardedDrafts.pageId, pageId));
      expect(JSON.stringify(kept.content)).toMatch(/early.*late/);
    }, 5_000);
    expect(await draftText()).not.toContain("late");
  });

  it("is refused when nothing changed, or the page was never published", async () => {
    await expect(discardDraft(db(), editor, { pageId, confirmedUserIds: [] })).rejects.toMatchObject(conflict);
    const unpublished = await makePage(editor, spaceId, { published: false });
    await expect(
      discardDraft(db(), editor, { pageId: unpublished.id, confirmedUserIds: [editorUser.id] }),
    ).rejects.toMatchObject(conflict);
  });

  it("can be undone, keeping the draft it replaces", async () => {
    await edit(editor, pageId, "first draft", "First title");
    await discardDraft(db(), editor, { pageId, confirmedUserIds: [editorUser.id] });
    await edit(other, pageId, "second draft");
    const [{ id }] = (await listDiscardedDrafts(db(), editor, { spaceId, slug })).drafts;
    const client = await open(editor);
    await recoverDraft(db(), other, { pageId, discardedId: id });
    await client.wasClosed();
    const draft = await draftRow(pageId);
    expect(draft).toMatchObject({ title: "First title", generation: 3 });
    expect([...draft.editorUserIds].sort()).toEqual([editorUser.id, otherUser.id].sort());
    expect((await open(editor)).json).toContain("first draft");
    const kept = (await listDiscardedDrafts(db(), editor, { spaceId, slug })).drafts;
    expect(kept.map(({ editors }) => editors)).toEqual([["Eve Else"], ["Ed Editor"]]);
    const events = await db()
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.targetId, pageId), eq(auditEvents.event, "pages.draft-recovered")));
    expect(events[0].details).toEqual({ generation: 1 });
    await expect(recoverDraft(db(), reader, { pageId, discardedId: id })).rejects.toMatchObject({ code: "forbidden" });
  });

  it("can't be undone after 30 days, when the cleanup deletes it", async () => {
    await edit(editor, pageId, "old");
    await discardDraft(db(), editor, { pageId, confirmedUserIds: [editorUser.id] });
    await edit(editor, pageId, "recent");
    await discardDraft(db(), editor, { pageId, confirmedUserIds: [editorUser.id] });
    const drafts = (await listDiscardedDrafts(db(), editor, { spaceId, slug })).drafts;
    expect(drafts).toHaveLength(2);
    await db()
      .update(discardedDrafts)
      .set({ discardedAt: sql`clock_timestamp() - interval '30 days'` })
      .where(eq(discardedDrafts.id, drafts[1].id));
    expect((await listDiscardedDrafts(db(), editor, { spaceId, slug })).drafts).toHaveLength(1);
    await expect(recoverDraft(db(), editor, { pageId, discardedId: drafts[1].id })).rejects.toMatchObject({ code: "not_found" });
    await deleteOldDiscardedDrafts(db());
    const rows = await db().select().from(discardedDrafts).where(eq(discardedDrafts.pageId, pageId));
    expect(rows.map(({ id }) => id)).toEqual([drafts[0].id]);
  });
});

describe("trash", () => {
  const trash = async () =>
    trashPage(db(), editor, { pageId, expectedVersion: (await pageRow(pageId)).version });

  it("closes connections, and a new title given on restoring reaches the document", async () => {
    const client = await open(editor);
    client.type("kept words");
    await client.sent();
    await trash();
    await client.wasClosed();
    await stored("kept words");
    await restorePage(db(), editor, { spaceId, pageId, newTitle: "Plan again" });
    const again = await open(editor);
    expect(again.document.getText(TITLE_FIELD).toString()).toBe("Plan again");
    expect(again.json).toContain("kept words");
    again.type("more");
    await stored("more");
    expect((await draftRow(pageId)).title).toBe("Plan again");
  });

  it("purging while text waits to be stored leaves nothing behind", async () => {
    await stopAll();
    server = await startServer({ storeDelayMs: 60_000, storeMaxDelayMs: 60_000 });
    await edit(editor, pageId, "x");
    await discardDraft(db(), editor, { pageId, confirmedUserIds: [editorUser.id] });
    const client = await open(editor);
    client.type("gone");
    await client.sent();
    await trash();
    await purgePage(db(), editor, { spaceId, pageId });
    await client.wasClosed();
    await server.stop();
    expect(await draftRow(pageId)).toBeUndefined();
    expect(await db().select().from(discardedDrafts).where(eq(discardedDrafts.pageId, pageId))).toEqual([]);
  });
});
