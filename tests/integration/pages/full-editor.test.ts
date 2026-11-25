import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";

import { getDatabase } from "@/db";
import { auditEvents, pageDrafts, pageVersions, users } from "@/db/schema";
import { readDocument } from "@/modules/collaboration/live-document";
import { CONTENT_FIELD } from "@/modules/collaboration/live-protocol";
import { SCHEMA_VERSION } from "@/modules/pages/schema-version";
import { addEmbedSite, listEmbedSites, removeEmbedSite } from "@/modules/organization/embed-sites";
import { anonymizeUser, deactivateUser } from "@/modules/organization/users";
import { parseContent, type Block, type PageContent } from "@/modules/pages/content";
import { findPeopleForPage, getPeopleNames } from "@/modules/pages/page-people";
import { copyPage, getPage } from "@/modules/pages/pages";
import type { Actor } from "@/modules/permissions/authorize";

import { actorFor, createUser } from "../../helpers/accounts";
import { connect, startServer, stopAll } from "../../helpers/live";
import { draftRow, key, makePage, publish, restrict, write } from "../../helpers/pages";
import { createSbuRow, createSpaceRow, grant } from "../../helpers/spaces";

const db = () => getDatabase();
type User = Awaited<ReturnType<typeof createUser>>;
let admin: Actor;
let editorUser: User;
let editor: Actor;
let readerUser: User;
let reader: Actor;
let outsider: User;
let spaceId: string;
let tag: string;

const doc = (...content: unknown[]): PageContent => parseContent({ type: "doc", content });
const p = (...content: unknown[]) => ({ type: "paragraph", content });
const embed = (url: string) => ({ type: "embed", attrs: { url } });

beforeEach(async () => {
  tag = randomUUID().slice(0, 8);
  admin = await actorFor(await createUser({ admin: true }));
  editorUser = await createUser({ name: `Edith ${tag}` });
  readerUser = await createUser({ name: `Reed ${tag}` });
  outsider = await createUser({ name: `Otto ${tag}` });
  [editor, reader] = [await actorFor(editorUser), await actorFor(readerUser)];
  spaceId = (await createSpaceRow((await createSbuRow([], [editorUser])).id)).id;
  await grant(spaceId, { type: "user", id: readerUser.id }, "space.view");
});

afterEach(async () => {
  vi.restoreAllMocks();
  await stopAll();
});

const read = async (actor: Actor, slug: string) => {
  const result = await getPage(db(), actor, { spaceId, slug });
  if (result.redirectTo !== undefined) throw new Error("Redirected");
  return result;
};

describe("finding people", () => {
  const find = async (pageId: string, query = tag) =>
    (await findPeopleForPage(db(), editor, { pageId, query })).map(({ id }) => id).sort();

  it("gives active people who can view the page, without email addresses", async () => {
    const page = await makePage(editor, spaceId);
    expect(await find(page.id)).toEqual([editorUser.id, readerUser.id].sort());
    const [person] = await findPeopleForPage(db(), editor, { pageId: page.id, query: "reed" });
    expect(Object.keys(person).sort()).toEqual(["id", "name"]);
    expect(await find(page.id, `otto ${tag}`)).toEqual([]);
    expect(await find(page.id, "")).toEqual([]);
    expect(await find(page.id, "%")).toEqual([]);
    await grant(spaceId, { type: "user", id: outsider.id }, "space.view");
    expect(await find(page.id)).toContain(outsider.id);
    await deactivateUser(db(), admin, outsider.id);
    expect(await find(page.id)).not.toContain(outsider.id);
  });

  it("leaves out people a restriction excludes, and readers of an unpublished page", async () => {
    const page = await makePage(editor, spaceId);
    await restrict(page, "view", [{ userId: editorUser.id }]);
    expect(await find(page.id)).toEqual([editorUser.id]);
    const below = await makePage(editor, spaceId, { parentId: page.id });
    expect(await find(below.id)).toEqual([editorUser.id]);
    const unpublished = await makePage(editor, spaceId, { published: false });
    expect(await find(unpublished.id)).toEqual([editorUser.id]);
  });

  it("gives at most ten", async () => {
    const page = await makePage(editor, spaceId);
    for (let count = 0; count < 11; count += 1) {
      const person = await createUser({ name: `Many ${tag} ${count}` });
      await grant(spaceId, { type: "user", id: person.id }, "space.view");
    }
    expect(await find(page.id, `many ${tag}`)).toHaveLength(10);
  });
});

describe("mentions and tasks", () => {
  const content = () =>
    doc(p({ type: "mention", attrs: { userId: readerUser.id } }), {
      type: "taskList",
      content: [
        { type: "taskItem", attrs: { checked: false, assigneeId: outsider.id, due: "2027-01-31" }, content: [p()] },
        { type: "taskItem", attrs: { checked: true }, content: [p()] },
      ],
    });

  it("show current names, also after anonymizing, and store IDs only", async () => {
    const page = await makePage(editor, spaceId);
    await write(editor, page.id, content());
    await publish(editor, page.id);
    expect((await read(reader, page.slug)).people).toEqual({
      [readerUser.id]: readerUser.name,
      [outsider.id]: outsider.name,
    });
    const stored = JSON.stringify(await db().select().from(pageVersions).where(eq(pageVersions.pageId, page.id)));
    expect(stored).not.toContain(tag);

    await db().update(users).set({ name: `Renamed ${tag}` }).where(eq(users.id, readerUser.id));
    await deactivateUser(db(), admin, outsider.id);
    await anonymizeUser(db(), admin, outsider.id);
    const { people } = await read(reader, page.slug);
    expect(people[readerUser.id]).toBe(`Renamed ${tag}`);
    expect(people[outsider.id]).not.toContain("Otto");
    const names = await getPeopleNames(db(), editor, { pageId: page.id, userIds: [readerUser.id, randomUUID()] });
    expect(names).toEqual({ [readerUser.id]: `Renamed ${tag}` });
  });

  it("give every published task an ID, and a copy's tasks new ones", async () => {
    const page = await makePage(editor, spaceId);
    await write(editor, page.id, content());
    await publish(editor, page.id);
    const ids = (blocks: unknown) =>
      ((blocks as PageContent).content[1] as Extract<Block, { type: "taskList" }>).content.map(({ attrs }) => attrs.id);
    const published = ids((await read(reader, page.slug)).content);
    expect(new Set(published).size).toBe(2);
    expect(published).not.toContain(undefined);
    const copied = await copyPage(db(), editor, { pageId: page.id, parentId: null, withChildren: false, key: key() });
    const copies = ids((await draftRow(copied.id)).content);
    expect(new Set([...published, ...copies]).size).toBe(4);
  });
});

describe("embeds", () => {
  it("are published only from allowed sites, and stop at once when a site is removed", async () => {
    const host = `${tag}.example`;
    const url = `https://${host}/video`;
    const page = await makePage(editor, spaceId);
    await write(editor, page.id, doc(embed(url)));
    await expect(publish(editor, page.id)).rejects.toMatchObject({ code: "validation_failed" });
    await addEmbedSite(db(), admin, { host: host.toUpperCase(), subdomains: false });
    await publish(editor, page.id);
    expect((await read(reader, page.slug)).embeds).toEqual({ [url]: { src: url, site: host } });

    const site = (await listEmbedSites(db(), admin)).find((item) => item.host === host)!;
    await removeEmbedSite(db(), admin, site.id);
    expect((await read(reader, page.slug)).embeds).toEqual({});
    // The version itself is unchanged.
    expect(JSON.stringify((await read(reader, page.slug)).content)).toContain(url);

    const events = await db().select().from(auditEvents).where(eq(auditEvents.actorUserId, admin.userId));
    const audited = events.filter(({ event }) => event.startsWith("organization.embed-site"));
    expect(audited.map(({ event, details }) => [event, details])).toEqual([
      ["organization.embed-site-added", { siteId: site.id }],
      ["organization.embed-site-removed", { siteId: site.id }],
    ]);
  });

  it("refuse this site, repeats and things that aren't sites", async () => {
    const add = (host: string) => addEmbedSite(db(), admin, { host, subdomains: true });
    for (const host of ["127.0.0.1", "not a site", "https://a.example"]) {
      await expect(add(host)).rejects.toMatchObject({ code: "validation_failed" });
    }
    await add(`${tag}.example`);
    await expect(add(`${tag}.example`)).rejects.toMatchObject({ code: "conflict" });
    await expect(removeEmbedSite(db(), admin, randomUUID())).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("older drafts and live editing", () => {
  it("opens, edits and publishes a version 1 draft as the newest version", async () => {
    const page = await makePage(editor, spaceId);
    const old = { type: "doc", content: [{ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Old" }] }] };
    await db()
      .update(pageDrafts)
      .set({ content: old, state: null, stateVersion: 0, schemaVersion: 1, editorUserIds: [editorUser.id] })
      .where(eq(pageDrafts.pageId, page.id));
    const server = await startServer();
    const client = await (await connect(server, editor, page.id)).synced();
    expect(client.json).toContain("Old");
    const status = new Y.XmlElement("status");
    status.setAttribute("label", "New");
    status.setAttribute("color", "green");
    const paragraph = new Y.XmlElement("paragraph");
    paragraph.insert(0, [status]);
    client.document.getXmlFragment(CONTENT_FIELD).push([paragraph]);
    await client.sent();
    await vi.waitFor(async () => expect((await draftRow(page.id)).schemaVersion).toBe(SCHEMA_VERSION), 5_000);
    await publish(editor, page.id);
    expect(JSON.stringify((await read(reader, page.slug)).content)).toMatch(/Old.*"New"/);
  });

  it("merges two people's changes to one table, list and task", async () => {
    const otherUser = await createUser();
    await grant(spaceId, { type: "user", id: otherUser.id }, "space.edit");
    const other = await actorFor(otherUser);
    const page = await makePage(editor, spaceId);
    const cell = () => ({ type: "tableCell", content: [p()] });
    await write(
      editor,
      page.id,
      doc(
        { type: "table", content: [0, 1].map(() => ({ type: "tableRow", content: [cell(), cell()] })) },
        { type: "taskList", content: [{ type: "taskItem", attrs: { id: randomUUID(), checked: false }, content: [p()] }] },
      ),
    );
    const server = await startServer();
    const [first, second] = await Promise.all(
      [editor, other].map(async (actor) => (await connect(server, actor, page.id)).synced()),
    );
    const body = (client: typeof first) => client.document.getXmlFragment(CONTENT_FIELD);
    const table = (client: typeof first) => body(client).get(0) as Y.XmlElement;
    const task = (client: typeof first) => (body(client).get(1) as Y.XmlElement).get(0) as Y.XmlElement;
    first.provider.disconnect();
    second.provider.disconnect();
    await Promise.all([first.wasClosed(), second.wasClosed()]);
    // One adds a row while the other adds a cell to each row, which leaves the table uneven.
    const makeCell = () => {
      const made = new Y.XmlElement("tableCell");
      made.insert(0, [new Y.XmlElement("paragraph")]);
      return made;
    };
    const row = new Y.XmlElement("tableRow");
    row.insert(0, [makeCell(), makeCell()]);
    table(first).push([row]);
    for (const item of table(second).toArray()) (item as Y.XmlElement).push([makeCell()]);
    task(first).setAttribute("checked", true as unknown as string);
    task(second).setAttribute("due", "2027-02-01");
    await Promise.all([first.provider.connect(), second.provider.connect()]);
    await vi.waitFor(() => {
      expect(first.json).toBe(second.json);
      expect(first.json).toContain('"due":"2027-02-01"');
      expect(first.json).toContain('"checked":true');
    }, 8_000);
    const merged = readDocument(first.document)!;
    const [made] = merged.content as [Extract<Block, { type: "table" }>];
    expect(made.content.map(({ content }) => content?.length)).toEqual([3, 3, 2]);
    // Uneven, but still publishable.
    await first.sent();
    await vi.waitFor(async () => expect((await draftRow(page.id)).editorUserIds).toHaveLength(2), 5_000);
    await publish(editor, page.id);
  }, 20_000);
});
