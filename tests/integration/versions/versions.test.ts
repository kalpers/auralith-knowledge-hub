import { randomUUID } from "node:crypto";

import { and, eq, inArray, sql } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { CollaborationServer } from "@/collaboration-server/server";
import { getEnv } from "@/config/env";
import { getDatabase } from "@/db";
import {
  auditEvents,
  discardedDrafts,
  fileVersions,
  files,
  idempotencyKeys,
  outboxEvents,
  pageDrafts,
  pageVersions,
  removedPageVersions,
  spaceGrants,
  spaces,
  storedObjects,
} from "@/db/schema";
import type { AppError } from "@/infrastructure/errors/app-error";
import { MissingObjectError, type FileStorageService } from "@/infrastructure/files/file-storage";
import { dispatchOutbox } from "@/infrastructure/outbox/dispatch-outbox";
import { withTransaction } from "@/infrastructure/transactions/with-transaction";
import { CONTENT_FIELD } from "@/modules/collaboration/live-protocol";
import { storeOpenDraft } from "@/modules/collaboration/store-open-draft";
import { createFileHandlers, fileEventDefinitions } from "@/modules/files/file-events";
import { purgeFile, purgeOldFiles } from "@/modules/files/file-trash";
import { listPageFiles, openFile, trashFile } from "@/modules/files/files";
import { purgeFilesOfPage } from "@/modules/files/page-files";
import type { ShownFile } from "@/modules/files/file-views";
import { addEmbedSite, listEmbedSites, removeEmbedSite } from "@/modules/organization/embed-sites";
import { anonymizeUser, deactivateUser } from "@/modules/organization/users";
import { EMPTY_CONTENT, parseContent, SCHEMA_VERSION, type PageContent } from "@/modules/pages/content";
import { deleteOldDiscardedDrafts, discardDraft, listDiscardedDrafts, recoverDraft } from "@/modules/pages/discarded-drafts";
import { copyPage, getPage, publishPage } from "@/modules/pages/pages";
import { removeRestriction } from "@/modules/pages/restrictions";
import { purgeOldTrash, purgePage, trashPage } from "@/modules/pages/trash";
import type { Actor } from "@/modules/permissions/authorize";
import { previewRemoval, removeVersions } from "@/modules/versions/removal";
import { previewRestore, restoreVersion } from "@/modules/versions/restore";
import { compareVersions, getVersion, listVersions } from "@/modules/versions/versions";

import { ownerDb } from "../../helpers/owner-database";
import { actorFor, auditOf, createUser } from "../../helpers/accounts";
import { makeReleasesDue, testDisk, upload } from "../../helpers/files";
import { connect, startServer, stopAll } from "../../helpers/live";
import { contentOf, draftRow, edit, key, makePage, pageRow, publish, restrict, write } from "../../helpers/pages";
import { createSbuRow, createSpaceRow, grant } from "../../helpers/spaces";

const db = () => getDatabase();
type User = Awaited<ReturnType<typeof createUser>>;
type Page = Awaited<ReturnType<typeof makePage>>;

let storage: FileStorageService;
let admin: Actor; // of the space
let editorUser: User;
let editor: Actor;
let otherUser: User;
let other: Actor;
let readerUser: User;
let reader: Actor;
let spaceId: string;
let page: Page;

beforeAll(() => {
  storage = testDisk();
});

beforeEach(async () => {
  const adminUser = await createUser({ name: "Ada Admin" });
  editorUser = await createUser({ name: "Ed Editor" });
  otherUser = await createUser({ name: "Eve Else" });
  readerUser = await createUser({ name: "Rae Reader" });
  [admin, editor, other, reader] = [await actorFor(adminUser), await actorFor(editorUser), await actorFor(otherUser), await actorFor(readerUser)];
  spaceId = (await createSpaceRow((await createSbuRow([], [adminUser])).id)).id;
  await grant(spaceId, { type: "user", id: editorUser.id }, "space.edit", "space.delete");
  await grant(spaceId, { type: "user", id: otherUser.id }, "space.edit");
  await grant(spaceId, { type: "user", id: readerUser.id }, "space.view");
  page = await makePage(editor, spaceId);
});

const codeOf = (work: Promise<unknown>) =>
  work.then(
    () => "done",
    (error: AppError) => error.code,
  );
const address = () => ({ spaceId, slug: page.slug });
const list = (actor: Actor, before?: number) => listVersions(db(), actor, { ...address(), before });
const numbers = async (actor: Actor) => (await list(actor)).versions.map(({ number }) => number);
const version = (number: number, actor = reader) => getVersion(db(), actor, { ...address(), number });
const current = async () => {
  const result = await getPage(db(), reader, address());
  if (result.redirectTo !== undefined) throw new Error("Redirected");
  return result;
};
const shownText = async () => JSON.stringify((await current()).content);
async function publishText(value: string, title?: string) {
  await edit(editor, page.id, value, title);
  await publish(editor, page.id);
  page = await pageRow(page.id);
}
const restore = (number: number, options: Partial<Parameters<typeof restoreVersion>[2]> = {}, actor = editor) =>
  restoreVersion(db(), actor, { pageId: page.id, number, note: null, confirmedUserIds: [], key: key(), ...options });
const remove = (removed: number[], options: Partial<Parameters<typeof removeVersions>[2]> = {}, actor = admin) =>
  removeVersions(db(), actor, { pageId: page.id, numbers: removed, reason: "credential", note: null, deleteDiscarded: false, fileVersionIds: [], ...options });
const preview = (removed: number[], deleteDiscarded = false) =>
  previewRemoval(db(), admin, { pageId: page.id, numbers: removed, deleteDiscarded });
const versionRows = () => db().select().from(pageVersions).where(eq(pageVersions.pageId, page.id)).orderBy(pageVersions.number);

describe("history", () => {
  it("lists versions newest first, with publisher, contributors and note", async () => {
    await edit(editor, page.id, "two");
    await edit(other, page.id, "two more");
    await publishPage(db(), other, { pageId: page.id, note: "Why it changed", key: key() });
    const { versions, mayRemove, page: described } = await list(reader);
    expect(versions).toMatchObject([
      { number: 2, removed: false, publishedBy: "Eve Else", note: "Why it changed", restoredFrom: null },
      { number: 1, removed: false, publishedBy: "Ed Editor", contributors: ["Ed Editor"], note: null },
    ]);
    expect(versions[0].removed === false && versions[0].contributors.sort()).toEqual(["Ed Editor", "Eve Else"]);
    expect(mayRemove).toBe(false);
    expect(described).toMatchObject({ currentVersion: 2, mayRestore: false });
  });

  it("is given 50 at a time, removed ones in their place", async () => {
    for (let count = 2; count <= 53; count += 1) await publishText(`${count}`);
    await remove([2, 30]);
    const first = await list(reader);
    expect(first.versions.map(({ number }) => number)).toEqual(Array.from({ length: 50 }, (_, index) => 53 - index));
    expect(first.versions.find(({ number }) => number === 30)?.removed).toBe(true);
    expect(first.olderThan).toBe(4);
    const second = await list(reader, first.olderThan);
    expect(second.versions.map(({ number, removed }) => [number, removed])).toEqual([[3, false], [2, true], [1, false]]);
    expect(second.olderThan).toBeUndefined();
  }, 60_000);

  it("keeps the title each version had, and follows old addresses", async () => {
    const old = page;
    await publishText("two", `Renamed ${randomUUID()}`);
    expect((await version(1)).version.title).toBe(old.title);
    expect((await version(1)).page).toMatchObject({ title: page.title, slug: page.slug });
    const byOld = await listVersions(db(), reader, { spaceId, slug: old.slug });
    expect(byOld.page.slug).toBe(page.slug);
  });

  it("says which version is before, skipping removed ones", async () => {
    await publishText("two");
    await publishText("three");
    expect((await version(3)).version).toMatchObject({ previous: 2, current: true });
    await remove([2]);
    expect((await version(3)).version.previous).toBe(1);
    expect((await version(1)).version).toMatchObject({ previous: undefined, current: false });
  });

  it("resolves links, people and files as the reader may see them today", async () => {
    const target = await makePage(editor, spaceId);
    const file = await upload(storage, editor, page.id, "x", { name: "seen.txt", place: "editor" });
    const content = parseContent({
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "link", marks: [{ type: "pageLink", attrs: { pageId: target.id } }] }, { type: "mention", attrs: { userId: otherUser.id } }] },
        { type: "media", attrs: { fileId: file.fileId, number: 1, shown: "file" } },
      ],
    });
    await write(editor, page.id, content);
    await publish(editor, page.id);
    await publishText("three");
    const before = await version(2);
    expect(Object.keys(before.references.links)).toEqual([target.id]);
    expect(before.references.people).toEqual({ [otherUser.id]: "Eve Else" });
    expect(Object.values(before.references.files)).toMatchObject([{ state: "ok", name: "seen.txt" }]);

    await restrict(target, "view", [{ userId: editorUser.id }]);
    await trashFile(db(), editor, { fileId: file.fileId, expectedVersion: 1 });
    const organizationAdmin = await actorFor(await createUser({ admin: true }));
    await deactivateUser(db(), organizationAdmin, otherUser.id);
    await anonymizeUser(db(), organizationAdmin, otherUser.id);
    const after = await version(2);
    expect(after.references.links).toEqual({});
    expect(Object.values(after.references.people)).not.toContain("Eve Else");
    expect(Object.values(after.references.files)).toMatchObject([{ state: "trashed" }]);
    const compared = await compareVersions(db(), reader, { ...address(), numbers: [3, 2] });
    expect(compared.references.links).toEqual({});
  });

  it("stops being readable at once when access is removed", async () => {
    await publishText("two");
    await version(1);
    await db().delete(spaceGrants).where(eq(spaceGrants.userId, readerUser.id));
    expect(await codeOf(version(1))).toBe("not_found");
    expect(await codeOf(list(reader))).toBe("not_found");
    expect(await codeOf(compareVersions(db(), reader, { ...address(), numbers: [1, 2] }))).toBe("not_found");
  });

  it("is kept however old it is (5.6)", async () => {
    await publishText("two");
    await ownerDb().execute(sql`alter table page_versions disable trigger user`);
    await db().update(pageVersions).set({ createdAt: new Date("2001-01-01") }).where(eq(pageVersions.pageId, page.id));
    await ownerDb().execute(sql`alter table page_versions enable trigger user`);
    await purgeOldTrash(db());
    await deleteOldDiscardedDrafts(db());
    await purgeOldFiles(db());
    expect(await numbers(reader)).toEqual([2, 1]);
  });
});

describe("comparing", () => {
  it("puts the lower number first, whatever the order asked", async () => {
    await publishText("two words here");
    await publishText("two things here");
    for (const pair of [[2, 3], [3, 2]] as [number, number][]) {
      const result = await compareVersions(db(), reader, { ...address(), numbers: pair });
      expect([result.from.number, result.to.number]).toEqual([2, 3]);
      const [change] = result.comparison.blocks;
      expect(change.kind === "changed" && change.inside.parts.map(({ kind }) => kind)).toEqual(["same", "removed", "added", "same"]);
    }
  });

  it("refuses a version with itself, and never uses the draft", async () => {
    await publishText("two");
    await edit(editor, page.id, "secret draft");
    expect(await codeOf(compareVersions(db(), reader, { ...address(), numbers: [2, 2] }))).toBe("validation_failed");
    const all = JSON.stringify([
      await compareVersions(db(), editor, { ...address(), numbers: [1, 2] }),
      await list(editor),
      await version(2, editor),
    ]);
    expect(all).not.toContain("secret draft");
  });
});

describe("restoring", () => {
  it("publishes the old content as a new version, under the current title", async () => {
    await publishText("wanted");
    await publishText("unwanted", `Renamed ${randomUUID()}`);
    const { path } = await restore(2, { note: "It was better" }, other);
    expect(path).toEqual({ spaceId, slug: page.slug });
    expect(await shownText()).toContain("wanted");
    expect((await current()).page.title).toBe(page.title);
    const [latest] = (await list(reader)).versions;
    expect(latest).toMatchObject({ number: 4, title: page.title, publishedBy: "Eve Else", contributors: ["Eve Else"], note: "It was better", restoredFrom: 2 });
    const draft = await draftRow(page.id);
    expect(draft).toMatchObject({ generation: 2, editorUserIds: [], title: page.title, state: null });
    expect(draft.content).toEqual((await versionRows())[3].content);
    expect(await auditOf(page.id)).toContain("pages.version-restored");
    // History is added to, never rewritten.
    expect((await versionRows()).map(({ number }) => number)).toEqual([1, 2, 3, 4]);
    expect((await current()).page.hasUnpublishedChanges).toBe(false);
  });

  it("the restored draft can be edited and published", async () => {
    await publishText("two");
    await restore(1);
    await publishText("after");
    expect(await shownText()).toContain("after");
    expect(await numbers(reader)).toEqual([4, 3, 2, 1]);
  });

  it("puts an unpublished draft aside once everyone in it is confirmed, and it can be recovered", async () => {
    await publishText("two");
    await edit(editor, page.id, "unpublished words", "Unpublished title");
    await edit(other, page.id, "unpublished words too");
    const { people } = await previewRestore(db(), editor, { pageId: page.id, number: 1 });
    expect(people.map(({ name }) => name)).toEqual(["Ed Editor", "Eve Else"]);
    expect(await codeOf(restore(1))).toBe("conflict");
    expect(await codeOf(restore(1, { confirmedUserIds: [editorUser.id] }))).toBe("conflict");
    expect(await numbers(reader)).toEqual([2, 1]);
    await restore(1, { confirmedUserIds: people.map(({ id }) => id) });
    expect((await current()).page.title).toBe(page.title);
    const { drafts } = await listDiscardedDrafts(db(), other, address());
    expect(drafts).toMatchObject([{ title: "Unpublished title" }]);
    await recoverDraft(db(), other, { pageId: page.id, discardedId: drafts[0].id });
    expect(JSON.stringify((await draftRow(page.id)).content)).toContain("unpublished words too");
  });

  it("refuses the current version, and missing and removed ones", async () => {
    await publishText("two");
    await publishText("three");
    await remove([1]);
    expect(await codeOf(restore(3))).toBe("conflict");
    expect(await codeOf(restore(1))).toBe("not_found");
    expect(await codeOf(restore(9))).toBe("not_found");
    expect(await codeOf(previewRestore(db(), editor, { pageId: page.id, number: 3 }))).toBe("conflict");
    expect(await numbers(reader)).toEqual([3, 2, 1]);
    expect((await draftRow(page.id)).generation).toBe(1);
  });

  it("happens once for one key, and permission is checked each time", async () => {
    await publishText("two");
    const same = { key: key() };
    await restore(1, same);
    await restore(1, same);
    expect(await numbers(reader)).toEqual([3, 2, 1]);
    expect(await codeOf(restore(2, same))).toBe("conflict");
    await db().delete(spaceGrants).where(eq(spaceGrants.userId, editorUser.id));
    expect(await codeOf(restore(1, same))).toBe("not_found");
  });

  it("leaves nothing behind when it fails", async () => {
    await publishText("two");
    await ownerDb().execute(sql`create function refuse_audit() returns trigger language plpgsql as $$ begin if new.event = 'pages.version-restored' then raise exception 'no'; end if; return new; end $$`);
    await ownerDb().execute(sql`create trigger refuse_audit before insert on audit_events for each row execute function refuse_audit()`);
    try {
      await expect(restore(1)).rejects.toThrow();
    } finally {
      await ownerDb().execute(sql`drop trigger refuse_audit on audit_events`);
      await ownerDb().execute(sql`drop function refuse_audit()`);
    }
    expect(await numbers(reader)).toEqual([2, 1]);
    expect((await draftRow(page.id)).generation).toBe(1);
    expect(await db().select().from(discardedDrafts).where(eq(discardedDrafts.pageId, page.id))).toEqual([]);
  });

  it("refuses in an archived space", async () => {
    await publishText("two");
    await db().update(spaces).set({ status: "archived" }).where(eq(spaces.id, spaceId));
    expect(await codeOf(restore(1))).toBe("forbidden");
    expect(await codeOf(remove([1]))).toBe("forbidden");
    expect(await numbers(reader)).toEqual([2, 1]);
  });

  it.each([1, 2])("writes schema version %i content as today's", async (schemaVersion) => {
    await publishText("two");
    const old = { type: "doc", content: [{ type: "orderedList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "from long ago" }] }] }] }] };
    await ownerDb().execute(sql`alter table page_versions disable trigger user`);
    await db().update(pageVersions).set({ content: old, schemaVersion }).where(and(eq(pageVersions.pageId, page.id), eq(pageVersions.number, 1)));
    await ownerDb().execute(sql`alter table page_versions enable trigger user`);
    await restore(1);
    const rows = await versionRows();
    expect(rows[2]).toMatchObject({ schemaVersion: SCHEMA_VERSION });
    expect(JSON.stringify(rows[2].content)).toContain("from long ago");
    expect(rows[0].schemaVersion).toBe(schemaVersion);
  });

  it("turns embeds no longer allowed into links, and says so first", async () => {
    const organizationAdmin = await actorFor(await createUser({ admin: true }));
    const host = `x${randomUUID().slice(0, 8)}.example`;
    await addEmbedSite(db(), organizationAdmin, { host, subdomains: false });
    const url = `https://${host}/board`;
    const content = parseContent({ type: "doc", content: [{ type: "embed", attrs: { url } }, { type: "expand", attrs: { title: "" }, content: [{ type: "embed", attrs: { url } }] }] });
    await write(editor, page.id, content);
    await publish(editor, page.id);
    await publishText("three");
    expect((await previewRestore(db(), editor, { pageId: page.id, number: 2 })).embeds).toBe(0);
    const site = (await listEmbedSites(db(), organizationAdmin)).find((item) => item.host === host)!;
    await removeEmbedSite(db(), organizationAdmin, site.id);
    expect((await previewRestore(db(), editor, { pageId: page.id, number: 2 })).embeds).toBe(1);
    await restore(2);
    const text = await shownText();
    expect(text).not.toContain('"embed"');
    expect(text.split(`"href":"${url}"`)).toHaveLength(3);
    // The old version is as it was, and the draft can be published.
    expect(JSON.stringify((await versionRows())[1].content)).toContain('"embed"');
    const draft = await draftRow(page.id);
    await write(editor, page.id, draft.content as PageContent, `Again ${randomUUID()}`);
    await publish(editor, page.id);
  });

  it("brings back content whose files are gone, and says so first", async () => {
    const add = async (name: string) => upload(storage, editor, page.id, name, { name, place: "editor" });
    const [kept, trashed, purged] = [await add("kept"), await add("trashed"), await add("purged")];
    await write(editor, page.id, media(kept, trashed, purged));
    await publish(editor, page.id);
    await publishText("three");
    for (const { fileId } of [trashed, purged]) await trashFile(db(), editor, { fileId, expectedVersion: 1 });
    await purgeFile(db(), admin, { spaceId, fileId: purged.fileId });
    expect((await previewRestore(db(), editor, { pageId: page.id, number: 2 })).files).toBe(2);
    await restore(2);
    const views = Object.values((await current()).files).map(({ state }) => state);
    expect(views.sort()).toEqual(["ok", "trashed"]);
  });

  it("takes turns with publishing and removal", async () => {
    await publishText("two");
    await edit(editor, page.id, "three");
    const outcomes = await Promise.all([
      codeOf(publish(editor, page.id)),
      codeOf(restore(1, { confirmedUserIds: [editorUser.id] }, other)),
      codeOf(restore(1, { confirmedUserIds: [editorUser.id] }, other)),
      codeOf(remove([1])),
    ]);
    for (const outcome of outcomes) expect(["done", "conflict", "not_found"]).toContain(outcome);
    const rows = await versionRows();
    const listed = await numbers(reader);
    expect(listed).toEqual([...listed].sort((a, b) => b - a));
    expect((await pageRow(page.id)).currentVersion).toBe(rows.at(-1)!.number);
    // Nothing is numbered twice, and each restore that worked made one version.
    const made = outcomes.slice(0, 3).filter((outcome) => outcome === "done").length;
    expect(Math.max(...listed)).toBe(2 + made);
  });
});

describe("restoring while people edit", () => {
  let server: CollaborationServer;
  beforeEach(async () => {
    server = await startServer();
    const env = getEnv() as Record<string, unknown>;
    const value = env.COLLAB_INTERNAL_URL;
    Object.defineProperty(env, "COLLAB_INTERNAL_URL", { configurable: true, get: () => value });
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await stopAll();
  });
  const reachable = (port: number) =>
    vi.spyOn(getEnv(), "COLLAB_INTERNAL_URL", "get").mockReturnValue(`http://127.0.0.1:${port}`);

  it("names editors whose text was only in memory, closes their connections and keeps late edits", async () => {
    await publishText("two");
    reachable(server.port);
    const client = await (await connect(server, other, page.id)).synced();
    client.type("typed just now");
    await client.sent();
    await storeOpenDraft(db(), editor, page.id);
    const { people } = await previewRestore(db(), editor, { pageId: page.id, number: 1 });
    expect(people.map(({ name }) => name)).toEqual(["Eve Else"]);
    client.type("and a little more");
    await client.sent();
    await restore(1, { confirmedUserIds: [otherUser.id] });
    await client.wasClosed();
    await vi.waitFor(async () => {
      const [kept] = await db().select().from(discardedDrafts).where(eq(discardedDrafts.pageId, page.id));
      expect(JSON.stringify(kept.content)).toContain("and a little more");
    }, 5_000);
    expect(await shownText()).not.toContain("typed just now");
    const again = await (await connect(server, other, page.id)).synced();
    expect(again.json).not.toContain("typed just now");
    again.type("on the restored text");
    await again.sent();
    await storeOpenDraft(db(), editor, page.id);
    await publish(editor, page.id);
    expect(await shownText()).toContain("on the restored text");
  });

  it("refuses old generations", async () => {
    await publishText("two");
    const client = await (await connect(server, other, page.id)).synced();
    const documentName = `${page.id}.1`;
    client.destroy();
    await restore(1);
    const late = await connect(server, other, page.id, { documentName });
    expect(await late.outcome()).toBe("refused");
  });

  it("is refused while the collaboration process can't be reached", async () => {
    await publishText("two");
    reachable(1);
    expect(await codeOf(storeOpenDraft(db(), editor, page.id))).toBe("unavailable");
  });

  it("text removed from a page stays in no stored state", async () => {
    const secret = `secret${randomUUID().replaceAll("-", "")}`;
    const client = await (await connect(server, editor, page.id)).synced();
    reachable(server.port);
    client.type(secret);
    await client.sent();
    await storeOpenDraft(db(), editor, page.id);
    await publish(editor, page.id);
    expect(Buffer.from((await draftRow(page.id)).state!).includes(secret)).toBe(true);
    const body = client.document.getXmlFragment(CONTENT_FIELD);
    body.delete(0, body.length);
    client.type("harmless");
    await client.sent();
    await storeOpenDraft(db(), editor, page.id);
    await publish(editor, page.id);
    client.destroy();
    await remove([2]);
    const rows = await Promise.all([
      db().select().from(pageVersions).where(eq(pageVersions.pageId, page.id)),
      db().select().from(pageDrafts).where(eq(pageDrafts.pageId, page.id)),
      db().select().from(discardedDrafts).where(eq(discardedDrafts.pageId, page.id)),
      db().select().from(removedPageVersions).where(eq(removedPageVersions.pageId, page.id)),
    ]);
    for (const row of rows.flat()) {
      const { state, ...rest } = row as typeof row & { state?: Uint8Array };
      expect(JSON.stringify(rest)).not.toContain(secret);
      if (state) expect(Buffer.from(state).includes(secret)).toBe(false);
    }
  });
});

function media(...shown: ShownFile[]): PageContent {
  return parseContent({
    type: "doc",
    content: shown.map(({ fileId, number }) => ({ type: "media", attrs: { fileId, number, shown: "file" } })),
  });
}

describe("removing versions", () => {
  it("deletes the content and keeps the number, times, publisher and remover", async () => {
    await edit(other, page.id, "hunter2 password");
    await publishPage(db(), other, { pageId: page.id, note: "added hunter2", key: key() });
    await publishText("safe");
    await remove([2], { note: "Rotated since" });
    const forReader = (await list(reader)).versions[1];
    expect(forReader).toMatchObject({ number: 2, removed: true, publishedBy: "Eve Else", removedBy: "Ada Admin" });
    expect(forReader).not.toHaveProperty("why");
    expect(JSON.stringify(forReader)).not.toContain("hunter2");
    expect((await list(admin)).versions[1]).toMatchObject({ why: { reason: "credential", note: "Rotated since" } });
    expect(JSON.stringify(await versionRows())).not.toContain("hunter2");
    for (const work of [
      () => version(2),
      () => version(2, admin),
      () => restore(2),
      () => remove([2]),
      () => compareVersions(db(), reader, { ...address(), numbers: [1, 2] }),
    ]) {
      expect(await codeOf(work())).toBe("not_found");
    }
    expect(await shownText()).toContain("safe");
  });

  it("is audited with numbers and a code only", async () => {
    await publishText("two words");
    await publishText("three words");
    await remove([2, 1], { note: "a private note", reason: "personal-data" });
    const rows = await db().select().from(auditEvents).where(and(eq(auditEvents.targetId, page.id), eq(auditEvents.event, "pages.versions-removed")));
    expect(rows).toMatchObject([{ actorUserId: admin.userId, details: { numbers: [1, 2], reason: "personal-data", discardedDraftsDeleted: false } }]);
    const everything = JSON.stringify([
      await db().select().from(auditEvents).where(eq(auditEvents.targetId, page.id)),
      await db().select().from(outboxEvents),
      await db().select().from(idempotencyKeys).where(eq(idempotencyKeys.actorUserId, editorUser.id)),
    ]);
    for (const hidden of ["a private note", "two words", "three words", page.title]) expect(everything).not.toContain(hidden);
  });

  it("refuses the current version, whatever else is chosen, and too many", async () => {
    await publishText("two");
    expect(await codeOf(remove([2]))).toBe("conflict");
    expect(await codeOf(remove([1, 2]))).toBe("conflict");
    expect(await codeOf(remove([1, 7]))).toBe("not_found");
    await expect(remove([])).rejects.toThrow();
    await expect(remove(Array.from({ length: 51 }, (_, index) => index + 1))).rejects.toThrow();
    expect(await numbers(reader)).toEqual([2, 1]);
    expect(await db().select().from(removedPageVersions).where(eq(removedPageVersions.pageId, page.id))).toEqual([]);
  });

  it("needs to view the page as well as administer the space", async () => {
    await publishText("two");
    const restriction = await restrict(page, "view", [{ userId: editorUser.id }]);
    expect(await codeOf(remove([1]))).toBe("not_found");
    expect(await codeOf(preview([1]))).toBe("not_found");
    expect(await codeOf(remove([1], {}, editor))).toBe("forbidden");
    await removeRestriction(db(), admin, { restrictionId: restriction.id, emailEnabled: false });
    await remove([1]);
  });

  it("numbers of removed versions are never used again", async () => {
    await publishText("two");
    await remove([1]);
    await publishText("three");
    await restore(2);
    expect(await numbers(reader)).toEqual([4, 3, 2, 1]);
  });

  it("goes with the page when it is purged", async () => {
    await publishText("two");
    await remove([1]);
    page = await pageRow(page.id);
    await trashPage(db(), editor, { pageId: page.id, expectedVersion: page.version });
    await purgePage(db(), admin, { spaceId, pageId: page.id });
    expect(await db().select().from(removedPageVersions).where(eq(removedPageVersions.pageId, page.id))).toEqual([]);
    expect(await versionRows()).toEqual([]);
  });

  it("leaves nothing half done when it fails", async () => {
    const file = await upload(storage, editor, page.id, "x", { name: "x", place: "editor" });
    await write(editor, page.id, media(file));
    await publish(editor, page.id);
    await publishText("three");
    const fileVersionIds = (await preview([2])).files.map(({ id }) => id);
    await ownerDb().execute(sql`create function refuse_audit() returns trigger language plpgsql as $$ begin if new.event = 'files.version-removed' then raise exception 'no'; end if; return new; end $$`);
    await ownerDb().execute(sql`create trigger refuse_audit before insert on audit_events for each row execute function refuse_audit()`);
    try {
      await expect(remove([2], { fileVersionIds })).rejects.toThrow();
    } finally {
      await ownerDb().execute(sql`drop trigger refuse_audit on audit_events`);
      await ownerDb().execute(sql`drop function refuse_audit()`);
    }
    expect((await versionRows()).map(({ number }) => number)).toEqual([1, 2, 3]);
    await openFile(db(), reader, { fileId: file.fileId, number: 1 });
  });
});

describe("discarded drafts and removal", () => {
  it("are kept unless chosen", async () => {
    await publishText("two");
    await edit(editor, page.id, "thrown away");
    await discardDraft(db(), editor, { pageId: page.id, confirmedUserIds: [editorUser.id] });
    await publishText("three");
    expect((await preview([1])).discardedDrafts).toBe(1);
    await remove([1]);
    expect((await listDiscardedDrafts(db(), editor, address())).drafts).toHaveLength(1);
    await remove([2], { deleteDiscarded: true });
    expect((await listDiscardedDrafts(db(), editor, address())).drafts).toEqual([]);
    const rows = await db().select().from(auditEvents).where(and(eq(auditEvents.targetId, page.id), eq(auditEvents.event, "pages.versions-removed"))).orderBy(auditEvents.occurredAt);
    expect(rows.map(({ details }) => (details as { discardedDraftsDeleted: boolean }).discardedDraftsDeleted)).toEqual([false, true]);
  });

  it("copies that restoring kept, which nobody edited and nobody can recover, always go", async () => {
    await publishText("a hidden password");
    await restore(1);
    expect(JSON.stringify(await db().select().from(discardedDrafts).where(eq(discardedDrafts.pageId, page.id)))).toContain("hidden password");
    await remove([2]);
    expect(await db().select().from(discardedDrafts).where(eq(discardedDrafts.pageId, page.id))).toEqual([]);
  });
});

describe("files and removal", () => {
  const add = (name: string, place: "editor" | "list" = "editor") => upload(storage, editor, page.id, `${name} ${randomUUID()}`, { name, place });
  const offered = async (removed: number[], deleteDiscarded = false) =>
    (await preview(removed, deleteDiscarded)).files.map(({ name, number }) => `${name} ${number}`);
  async function publishFilesShown(...shown: ShownFile[]) {
    await write(editor, page.id, shown.length ? media(...shown) : EMPTY_CONTENT);
    await publish(editor, page.id);
    page = await pageRow(page.id);
  }
  const keyOf = async ({ fileId, number }: ShownFile) =>
    (
      await db()
        .select({ key: storedObjects.key })
        .from(fileVersions)
        .innerJoin(storedObjects, eq(storedObjects.id, fileVersions.storedObjectId))
        .where(and(eq(fileVersions.fileId, fileId), eq(fileVersions.number, number)))
    )[0].key;
  const dispatch = () =>
    makeReleasesDue().then(() =>
      dispatchOutbox(db(), fileEventDefinitions, createFileHandlers(storage), { events: ["files.object-released"] }),
    );
  const isStored = (objectKey: string) =>
    storage.read(objectKey).then(
      (stream) => {
        stream.destroy();
        return true;
      },
      (error: unknown) => {
        if (error instanceof MissingObjectError) return false;
        throw error;
      },
    );
  const removeWithFiles = async (removed: number[], deleteDiscarded = false) =>
    remove(removed, { deleteDiscarded, fileVersionIds: (await preview(removed, deleteDiscarded)).files.map(({ id }) => id) });

  it("a sensitive first version of a replaced picture goes, and the good one stays", async () => {
    const first = await add("shot");
    await publishFilesShown(first);
    const second = await add("shot");
    expect(second).toMatchObject({ fileId: first.fileId, number: 2 });
    await publishFilesShown(second);
    const objectKey = await keyOf(first);
    expect(await offered([2])).toEqual(["shot 1"]);
    await removeWithFiles([2]);
    expect(await codeOf(openFile(db(), reader, first))).toBe("not_found");
    expect(await codeOf(openFile(db(), admin, first))).toBe("not_found");
    await openFile(db(), reader, second);
    expect((await listPageFiles(db(), editor, page.id)).files[0].versions.map(({ view }) => view.number)).toEqual([2]);
    expect(await isStored(objectKey)).toBe(true);
    await dispatch();
    expect(await isStored(objectKey)).toBe(false);
    expect(await isStored(await keyOf(second))).toBe(true);
    expect(await auditOf(first.fileId)).toContain("files.version-removed");
    // Its number is never used again.
    expect((await add("shot")).number).toBe(3);
  });

  it("is never offered while a remaining version, the draft or a kept discarded draft uses it", async () => {
    const [a, b, c, d] = [await add("a"), await add("b"), await add("c"), await add("d")];
    await publishFilesShown(a, b, c, d);
    await publishFilesShown(b);
    await write(editor, page.id, media(c));
    await discardDraft(db(), editor, { pageId: page.id, confirmedUserIds: [editorUser.id] });
    await publishFilesShown(); // version 4
    await write(editor, page.id, media(d));
    expect(await offered([2])).toEqual(["a 1"]);
    expect(await offered([2], true)).toEqual(["a 1", "c 1"]);
    expect(await offered([2, 3], true)).toEqual(["a 1", "b 1", "c 1"]);
    const ids = (await preview([2, 3], true)).files.map(({ id }) => id);
    expect(await codeOf(remove([2], { fileVersionIds: ids }))).toBe("conflict");
    expect((await versionRows()).map(({ number }) => number)).toContain(2);
    await remove([2, 3], { deleteDiscarded: true, fileVersionIds: ids });
    await openFile(db(), editor, d);
  });

  it("is not offered when a draft that isn't valid uses it", async () => {
    const file = await add("a");
    await publishFilesShown(file);
    await publishFilesShown();
    await write(editor, page.id, media(file));
    await db().update(pageDrafts).set({ content: null }).where(eq(pageDrafts.pageId, page.id));
    expect(await offered([2])).toEqual([]);
  });

  it("stays when not chosen", async () => {
    const file = await add("a");
    await publishFilesShown(file);
    await publishFilesShown();
    await remove([2]);
    await openFile(db(), reader, file);
  });

  it("is suggested unless it was added in the file list, or that isn't known", async () => {
    const [drawn, shared, unknown] = [await add("drawn"), await add("shared", "list"), await add("unknown")];
    await ownerDb().execute(sql`alter table file_versions disable trigger user`);
    await db().update(fileVersions).set({ addedIn: null }).where(eq(fileVersions.fileId, unknown.fileId));
    await ownerDb().execute(sql`alter table file_versions enable trigger user`);
    await publishFilesShown(drawn, shared, unknown);
    await publishFilesShown();
    const { files: found } = await preview([2]);
    expect(found.map(({ name, suggested }) => [name, suggested])).toEqual([["drawn", true], ["shared", false], ["unknown", false]]);
  });

  it("the file goes when no version of it is left", async () => {
    const file = await add("a");
    await publishFilesShown(file);
    await publishFilesShown();
    await removeWithFiles([2]);
    expect(await db().select().from(files).where(eq(files.id, file.fileId))).toEqual([]);
    expect(await auditOf(file.fileId)).toEqual(expect.arrayContaining(["files.version-removed", "files.purged"]));
  });

  it("bytes a copied page shares stay until it lets go too", async () => {
    const file = await add("a");
    await publishFilesShown(file);
    const copy = await copyPage(db(), editor, { pageId: page.id, parentId: null, withChildren: false, key: key() });
    await publishFilesShown();
    const objectKey = await keyOf(file);
    await removeWithFiles([2]);
    await dispatch();
    expect(await isStored(objectKey)).toBe(true);
    const [copied] = (await listPageFiles(db(), editor, copy.id)).files;
    await openFile(db(), editor, { fileId: copied.id, number: 1 });
  });

  it("content that still names a removed version can be published, and shows it as deleted", async () => {
    const first = await add("a");
    await publishFilesShown(first);
    const second = await add("a");
    await publishFilesShown(second);
    await removeWithFiles([2]);
    // As an old browser could.
    await publishFilesShown(first, second);
    expect(Object.values((await current()).files)).toMatchObject([{ number: 2 }]);
    await write(editor, page.id, media({ ...first, number: 7 }));
    expect(await codeOf(publish(editor, page.id))).toBe("validation_failed");
  });

  it("other pages' files can't be named for removal", async () => {
    await publishFilesShown();
    const elsewhere = await makePage(editor, spaceId);
    const file = await upload(storage, editor, elsewhere.id, "x", { name: "x" });
    const [row] = await db().select().from(fileVersions).where(eq(fileVersions.fileId, file.fileId));
    expect(await codeOf(remove([1], { fileVersionIds: [row.id] }))).toBe("conflict");
    // Not even when a version names one, which publishing refuses.
    await ownerDb().execute(sql`alter table page_versions disable trigger user`);
    await db().update(pageVersions).set({ content: media(file) }).where(and(eq(pageVersions.pageId, page.id), eq(pageVersions.number, 1)));
    await ownerDb().execute(sql`alter table page_versions enable trigger user`);
    expect(await offered([1])).toEqual([]);
    expect(await codeOf(remove([1], { fileVersionIds: [row.id] }))).toBe("conflict");
    await openFile(db(), reader, file);
  });

  it("purging the page's files still works afterwards", async () => {
    const first = await add("a");
    await publishFilesShown(first);
    await publishFilesShown(await add("a"));
    await removeWithFiles([2]);
    await withTransaction(db(), (tx) => purgeFilesOfPage(tx, "system", page));
    expect(await db().select().from(files).where(eq(files.pageId, page.id))).toEqual([]);
  });
});

describe("the database refuses", () => {
  const refused = async (work: Promise<unknown>) => {
    const error = await work.then(
      () => undefined,
      (reason: Error) => reason,
    );
    expect(String((error?.cause as Error | undefined)?.message)).toContain("append-only");
  };
  beforeEach(async () => {
    await publishText("two");
    await publishText("three");
    await remove([1]);
  });

  it("every change to versions and removals, outside the two exceptions", async () => {
    const ofPage = eq(pageVersions.pageId, page.id);
    const removed = eq(removedPageVersions.pageId, page.id);
    await refused(db().update(pageVersions).set({ note: "x" }).where(ofPage));
    await refused(db().update(pageVersions).set({ restoredFrom: 1 }).where(ofPage));
    await refused(db().delete(pageVersions).where(ofPage));
    await refused(db().delete(pageVersions).where(and(ofPage, eq(pageVersions.number, 2))));
    await refused(db().update(removedPageVersions).set({ note: null, reason: "other" }).where(removed));
    await refused(db().delete(removedPageVersions).where(removed));
    // As the owner, so the trigger is what refuses. The runtime role may not truncate at all.
    await refused(ownerDb().execute(sql`truncate removed_page_versions`));
    await refused(ownerDb().execute(sql`truncate page_versions`));
  });

  it("removing the current version, even when recorded", async () => {
    await db().insert(removedPageVersions).values({
      organizationId: page.organizationId,
      pageId: page.id,
      number: 3,
      publishedByUserId: editorUser.id,
      publishedAt: new Date(),
      removedByUserId: admin.userId,
      reason: "other",
    });
    await refused(db().delete(pageVersions).where(and(eq(pageVersions.pageId, page.id), eq(pageVersions.number, 3))));
  });

  it("removing file versions other than the one named", async () => {
    const [a, b] = [await upload(storage, editor, page.id, "a", { name: "a" }), await upload(storage, editor, page.id, "b", { name: "b" })];
    const rows = await db().select().from(fileVersions).where(inArray(fileVersions.fileId, [a.fileId, b.fileId]));
    await refused(
      db().transaction(async (tx) => {
        await tx.execute(sql`select set_config('scribehall.removing_file_version', ${rows[0].id}, true)`);
        await tx.delete(fileVersions).where(eq(fileVersions.id, rows[1].id));
      }),
    );
  });

  it("a restored version that names itself or a later one", async () => {
    await expect(
      db().insert(pageVersions).values({ organizationId: page.organizationId, pageId: page.id, number: 9, title: "x", content: contentOf("x"), schemaVersion: SCHEMA_VERSION, publishedByUserId: editorUser.id, contributorUserIds: [], restoredFrom: 9 }),
    ).rejects.toThrow();
  });
});
