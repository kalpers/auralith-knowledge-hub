import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

import { and, eq, isNotNull, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";

import { getDatabase } from "@/db";
import {
  accessRequests,
  auditEvents,
  idempotencyKeys,
  notificationPreferences,
  notifications,
  outboxEvents,
  pages,
  spaces,
  users,
  watches,
} from "@/db/schema";
import { dispatchOutbox } from "@/infrastructure/outbox/dispatch-outbox";
import { createAnnouncementHandlers } from "@/modules/notifications/announce";
import { createNotificationEmailHandlers } from "@/modules/notifications/notification-emails";
import { notificationEventDefinitions } from "@/modules/notifications/notification-events";
import { DEFAULT_EMAIL, type NotificationKind } from "@/modules/notifications/notification-kinds";
import {
  countUnread,
  deleteOldNotifications,
  listNotifications,
  markAllRead,
  openNotification,
} from "@/modules/notifications/notifications";
import { setMyPreferences } from "@/modules/notifications/preferences";
import { findShareTargets, getShareOptions, sharePage } from "@/modules/notifications/sharing";
import { getPageWatch, listMyWatches, setPageWatch, setSpaceWatch } from "@/modules/notifications/watching";
import { anonymizeUser, deactivateUser } from "@/modules/organization/users";
import { listAccessRequests, requestAccess, requestAccessFor } from "@/modules/pages/access-requests";
import type { PageContent } from "@/modules/pages/content";
import { copyPage } from "@/modules/pages/pages";
import { removeRestriction } from "@/modules/pages/restrictions";
import { purgePage, trashPage } from "@/modules/pages/trash";
import type { Actor } from "@/modules/permissions/authorize";
import { removeVersions } from "@/modules/versions/removal";
import { restoreVersion } from "@/modules/versions/restore";

import { actorFor, auditOf, createUser } from "../../helpers/accounts";
import { contentOf, edit, key, makePage, pageRow, publish, restrict, write } from "../../helpers/pages";
import { createGroupRow, createPersonalSpaceRow, createSbuRow, createSpaceRow, grant } from "../../helpers/spaces";

const db = () => getDatabase();
type User = Awaited<ReturnType<typeof createUser>>;

let spaceId: string;
let adminUser: User;
let authorUser: User;
let readerUser: User;
let otherUser: User;
let outsideUser: User;
let admin: Actor;
let author: Actor;
let reader: Actor;
let other: Actor;
let outside: Actor;

beforeEach(async () => {
  await db().delete(outboxEvents);
  [adminUser, authorUser, readerUser, otherUser, outsideUser] = await Promise.all(
    ["Ada Admin", "Art Author", "Rae Reader", "Oto Other", "Olu Outside"].map((name) => createUser({ name })),
  );
  [admin, author, reader, other, outside] = await Promise.all(
    [adminUser, authorUser, readerUser, otherUser, outsideUser].map(actorFor),
  );
  spaceId = (await createSpaceRow((await createSbuRow([], [adminUser])).id)).id;
  await grant(spaceId, { type: "user", id: authorUser.id }, "space.edit");
  await grant(spaceId, { type: "user", id: otherUser.id }, "space.edit", "space.delete");
  await grant(spaceId, { type: "user", id: readerUser.id }, "space.view");
});

let mail: { to: string; subject: string; text: string }[] = [];
let failing = false;
beforeEach(() => {
  mail = [];
  failing = false;
});

/** As the worker does. */
async function announce(emailEnabled = false) {
  await dispatchOutbox(db(), notificationEventDefinitions, createAnnouncementHandlers(db(), emailEnabled), {
    events: ["notifications.version-published"],
  });
}
async function sendMail() {
  await dispatchOutbox(
    db(),
    notificationEventDefinitions,
    createNotificationEmailHandlers(db(), async (message) => {
      if (failing) throw new Error("refused");
      mail.push(message);
    }),
    { events: ["notifications.email-due"] },
  );
}
/** Makes waiting email due. */
async function later() {
  await db()
    .update(outboxEvents)
    .set({ availableAt: sql`clock_timestamp()` })
    .where(eq(outboxEvents.status, "pending"));
}
const again = (event = "notifications.version-published") =>
  db()
    .update(outboxEvents)
    .set({ status: "pending", deliveredAt: null, availableAt: sql`clock_timestamp()` })
    .where(eq(outboxEvents.event, event));

const list = async (actor: Actor) => (await listNotifications(db(), actor)).notifications;
const kinds = async (actor: Actor) => (await list(actor)).map(({ kind }) => kind);
const newPage = (title = `Page ${randomUUID()}`) => makePage(author, spaceId, { title });
/** Edited and published by one person. */
async function change(pageId: string, text: string, actor = author) {
  await edit(actor, pageId, text);
  await publish(actor, pageId);
}
const watch = (actor: Actor, pageId: string, watching = true) => setPageWatch(db(), actor, { pageId, watching });
const naming = (mentions: string[], tasks: { id: string; assigneeId?: string; checked?: boolean }[] = []) =>
  ({
    type: "doc",
    content: [
      { type: "paragraph", content: mentions.map((userId) => ({ type: "mention", attrs: { userId } })) },
      ...(tasks.length
        ? [{
            type: "taskList",
            content: tasks.map(({ id, assigneeId, checked = false }) => ({
              type: "taskItem",
              attrs: { id, checked, ...(assigneeId && { assigneeId }) },
              content: [{ type: "paragraph", content: [{ type: "text", text: randomUUID() }] }],
            })),
          }]
        : []),
    ],
  }) as unknown as PageContent;
async function name(pageId: string, content: PageContent, actor = author) {
  await write(actor, pageId, content);
  await publish(actor, pageId);
}
const share = (actor: Actor, pageId: string, to: { userIds?: string[]; groupIds?: string[] }, extra: object = {}) =>
  sharePage(db(), actor, { pageId, userIds: [], groupIds: [], note: null, key: key(), emailEnabled: false, ...to, ...extra });
const watchRows = (userId: string) => db().select().from(watches).where(eq(watches.userId, userId));
const choose = (actor: Actor, email: Partial<Record<NotificationKind, boolean>>, autoWatch = true) =>
  setMyPreferences(db(), actor, { autoWatch, email: { ...DEFAULT_EMAIL, ...email } });

describe("published changes", () => {
  it("reach watchers of the page and of the space, once, but not the publisher", async () => {
    const page = await newPage();
    await announce();
    await watch(reader, page.id);
    await setSpaceWatch(db(), reader, { spaceId, watching: true });
    await setSpaceWatch(db(), other, { spaceId, watching: true });
    await change(page.id, "two");
    expect(await kinds(reader)).toEqual([]); // Only after commit, by the worker.
    await announce();
    for (const actor of [reader, other]) {
      expect(await list(actor)).toMatchObject([
        { kind: "published", actor: "Art Author", title: page.title, firstVersion: 2, lastVersion: 2, readAt: null },
      ]);
    }
    expect(await kinds(author)).toEqual([]);
    expect(await kinds(admin)).toEqual([]);
  });

  it("include a first publish in a watched space, and only pages the watcher can view", async () => {
    await setSpaceWatch(db(), reader, { spaceId, watching: true });
    const secret = await makePage(author, spaceId, { published: false });
    await restrict(secret, "view", [{ userId: authorUser.id }]);
    await publish(author, secret.id);
    const open = await newPage();
    await announce();
    expect((await list(reader)).map(({ title }) => title)).toEqual([open.title]);
  });

  it("by one person are grouped until read, and others' are separate", async () => {
    const page = await newPage();
    await watch(reader, page.id);
    for (const text of ["2", "3", "4"]) await change(page.id, text);
    await announce();
    await change(page.id, "5", other);
    await announce();
    expect(await list(reader)).toMatchObject([
      { actor: "Oto Other", firstVersion: 5, lastVersion: 5 },
      // The first version came before the watch, but its announcement after.
      { actor: "Art Author", lastVersion: 4 },
    ]);
    expect(await countUnread(db(), reader)).toBe(2);
    await markAllRead(db(), reader);
    await change(page.id, "6");
    await announce();
    expect(await countUnread(db(), reader)).toBe(1);
    expect((await list(reader)).map(({ lastVersion }) => lastVersion)).toEqual([6, 5, 4]);
  });

  it("delivered again, even once read, or late, change nothing", async () => {
    const page = await newPage();
    await watch(reader, page.id);
    await change(page.id, "2");
    await name(page.id, naming([otherUser.id]));
    await announce();
    const before = await db().select().from(notifications).where(eq(notifications.pageId, page.id));
    await again();
    await announce();
    await again();
    await Promise.all([announce(), announce()]);
    expect(await db().select().from(notifications).where(eq(notifications.pageId, page.id))).toEqual(before);
    expect((await db().select().from(outboxEvents)).map(({ status }) => status)).not.toContain("pending");
    await markAllRead(db(), reader);
    await again();
    await announce();
    expect(await countUnread(db(), reader)).toBe(0);
    expect(await list(reader)).toHaveLength(1);
  });

  it("handled at the same time make one notice", async () => {
    const page = await newPage();
    await announce();
    await watch(reader, page.id);
    for (const text of ["2", "3", "4", "5"]) await change(page.id, text);
    await Promise.all([announce(), announce(), announce()]);
    expect(await list(reader)).toMatchObject([{ lastVersion: 5 }]);
  });

  it("of a removed version, and of a trashed or purged page, tell no one", async () => {
    const removed = await newPage();
    const trashed = await newPage();
    const purged = await newPage();
    await announce();
    for (const page of [removed, trashed, purged]) await watch(reader, page.id);
    await name(removed.id, naming([readerUser.id]));
    await name(removed.id, naming([]), author);
    await removeVersions(db(), admin, {
      pageId: removed.id,
      numbers: [2],
      reason: "other",
      note: null,
      deleteDiscarded: false,
      fileVersionIds: [],
    });
    for (const page of [trashed, purged]) {
      await change(page.id, "two");
      await trashPage(db(), other, { pageId: page.id, expectedVersion: (await pageRow(page.id)).version });
    }
    await purgePage(db(), admin, { spaceId, pageId: purged.id });
    await announce();
    // Version 3 of the first only.
    expect(await list(reader)).toMatchObject([{ kind: "published", lastVersion: 3 }]);
    expect(await db().select().from(outboxEvents).where(eq(outboxEvents.status, "failed"))).toEqual([]);
  });

  it("stay hidden while access is lost, and return with it", async () => {
    const page = await newPage();
    await announce();
    await watch(reader, page.id);
    await change(page.id, "2");
    await announce();
    const hide = await restrict(page, "view", [{ userId: authorUser.id }]);
    expect(await list(reader)).toEqual([]);
    expect(await countUnread(db(), reader)).toBe(0);
    await change(page.id, "3");
    await announce();
    await removeRestriction(db(), author, { restrictionId: hide.id, emailEnabled: false });
    // Nothing was added while it was hidden.
    expect(await list(reader)).toMatchObject([{ lastVersion: 2 }]);
    await change(page.id, "4");
    await announce();
    expect(await list(reader)).toMatchObject([{ lastVersion: 4 }]);
  });
});

describe("mentions and tasks", () => {
  it("come before published changes, with the task first", async () => {
    const page = await newPage();
    await announce();
    for (const actor of [reader, other]) await watch(actor, page.id);
    await name(
      page.id,
      naming([readerUser.id, otherUser.id, authorUser.id], [{ id: randomUUID(), assigneeId: otherUser.id }]),
    );
    await announce();
    expect(await kinds(reader)).toEqual(["mention"]);
    expect(await kinds(other)).toEqual(["task"]);
    expect(await kinds(author)).toEqual([]);
  });

  it("are announced once, from published versions only", async () => {
    const page = await newPage();
    await announce();
    const id = randomUUID();
    await write(author, page.id, naming([readerUser.id], [{ id, assigneeId: otherUser.id }]));
    await announce();
    expect(await kinds(reader)).toEqual([]);
    await publish(author, page.id);
    await name(page.id, naming([readerUser.id], [{ id, assigneeId: otherUser.id, checked: true }]));
    await announce();
    expect(await kinds(reader)).toEqual(["mention"]);
    expect(await kinds(other)).toEqual(["task"]);
  });

  it("don't reach people who can't view the page, deactivated people or unknown IDs", async () => {
    const page = await newPage();
    await announce();
    const gone = await createUser({ status: "deactivated" });
    await grant(spaceId, { type: "user", id: gone.id }, "space.view");
    await name(page.id, naming([outsideUser.id, gone.id, randomUUID()]));
    await announce();
    await grant(spaceId, { type: "user", id: outsideUser.id }, "space.view");
    expect(await kinds(outside)).toEqual([]);
    expect(await db().select().from(notifications).where(eq(notifications.userId, gone.id))).toEqual([]);
  });

  it("aren't announced by a restored version, which tells watchers", async () => {
    const page = await newPage();
    await name(page.id, naming([readerUser.id]));
    await name(page.id, contentOf("nobody"));
    await announce();
    await markAllRead(db(), reader);
    await watch(other, page.id);
    await restoreVersion(db(), author, { pageId: page.id, number: 2, note: null, confirmedUserIds: [], key: key() });
    await announce();
    expect(await countUnread(db(), reader)).toBe(0);
    expect(await list(other)).toMatchObject([{ kind: "published", lastVersion: 4 }]);
  });

  it("still arrive on a muted page", async () => {
    const page = await newPage();
    await announce();
    await watch(reader, page.id, false);
    await name(page.id, naming([readerUser.id]));
    await announce();
    expect(await kinds(reader)).toEqual(["mention"]);
  });
});

describe("watching", () => {
  it("starts by creating, copying or editing, and not by being a child copy", async () => {
    const page = await newPage();
    await makePage(author, spaceId, { parentId: page.id });
    expect((await getPageWatch(db(), author, page.id)).watching).toBe(true);
    const copy = await copyPage(db(), other, { pageId: page.id, parentId: null, withChildren: true, key: key() });
    expect((await watchRows(otherUser.id)).map(({ pageId }) => pageId)).toEqual([copy.id]);
    // A contributor whose work another person publishes.
    await edit(other, page.id, "by other");
    await publish(author, page.id);
    await announce();
    expect((await getPageWatch(db(), other, page.id)).watching).toBe(true);
    expect(await list(other)).toMatchObject([{ kind: "published", actor: "Art Author" }]);
  });

  it("can be turned off for the future", async () => {
    await choose(author, {}, false);
    const page = await newPage();
    await change(page.id, "two");
    expect(await watchRows(authorUser.id)).toEqual([]);
  });

  it("stopped on a page is remembered, also within a watched space", async () => {
    const page = await newPage();
    await announce();
    await setSpaceWatch(db(), other, { spaceId, watching: true });
    expect(await getPageWatch(db(), other, page.id)).toEqual({ watching: true, throughSpace: true });
    await watch(other, page.id, false);
    expect(await getPageWatch(db(), other, page.id)).toEqual({ watching: false, throughSpace: false });
    await change(page.id, "mine", other);
    await change(page.id, "theirs");
    await announce();
    expect(await kinds(other)).toEqual([]);
    expect((await listMyWatches(db(), other)).pages).toMatchObject([{ id: page.id, state: "muted" }]);
    await watch(other, page.id);
    await change(page.id, "again");
    await announce();
    expect(await kinds(other)).toEqual(["published"]);
    await setSpaceWatch(db(), other, { spaceId, watching: false });
    expect((await listMyWatches(db(), other)).spaces).toEqual([]);
  });

  it("works in an archived space, and for a page that was never published", async () => {
    const draft = await makePage(author, spaceId, { published: false });
    await watch(other, draft.id);
    const page = await newPage();
    await db().update(spaces).set({ status: "archived" }).where(eq(spaces.id, spaceId));
    await watch(reader, page.id);
    expect((await getPageWatch(db(), reader, page.id)).watching).toBe(true);
  });

  it("is given once to owners and contributors of pages that exist already, if active", async () => {
    const page = await newPage();
    await edit(other, page.id, "x");
    await publish(author, page.id);
    const gone = await createUser({ status: "deactivated" });
    const theirs = await newPage();
    await db().update(pages).set({ ownerUserId: gone.id }).where(eq(pages.id, theirs.id));
    await watch(author, theirs.id, false);
    await db().delete(watches).where(eq(watches.pageId, page.id));
    await db().execute(readFileSync("drizzle/migrations/0014_watch-own-pages.sql", "utf8"));
    const found = async (pageId: string) =>
      (await db().select().from(watches).where(eq(watches.pageId, pageId))).map(({ userId, state }) => [userId, state]).sort();
    expect(await found(page.id)).toEqual([[authorUser.id, "watching"], [otherUser.id, "watching"]].sort());
    // A choice already made stays.
    expect(await found(theirs.id)).toEqual([[authorUser.id, "muted"]]);
  });
});

describe("sharing", () => {
  it("sends a link with the note to people who can view the page, and names those who can't", async () => {
    const page = await newPage();
    const answer = await share(reader, page.id, { userIds: [otherUser.id, outsideUser.id] }, { note: "Look" });
    expect(answer).toEqual({ withoutAccess: [{ id: outsideUser.id, name: "Olu Outside" }], partlyWithoutAccess: [] });
    expect(await list(other)).toMatchObject([
      { kind: "share", actor: "Rae Reader", note: "Look", title: page.title, path: `/spaces/${spaceId}/pages/${page.slug}` },
    ]);
    // It gave no access, and nothing waits for it.
    await grant(spaceId, { type: "user", id: outsideUser.id }, "space.view");
    expect(await list(outside)).toEqual([]);
  });

  it("with a group reaches members who can view it, once, without saying who can't", async () => {
    const page = await newPage();
    const mixed = await createGroupRow(null, [otherUser, outsideUser, readerUser]);
    const open = await createGroupRow(null, [otherUser, adminUser]);
    const answer = await share(reader, page.id, { userIds: [otherUser.id], groupIds: [mixed.id, open.id] });
    expect(answer).toEqual({ withoutAccess: [], partlyWithoutAccess: [mixed.name] });
    expect(JSON.stringify(answer)).not.toContain("Outside");
    expect(await kinds(other)).toEqual(["share"]);
    expect(await kinds(admin)).toEqual(["share"]);
    expect(await kinds(reader)).toEqual([]);
    // Nothing waits for the member without access either.
    expect(await db().select().from(notifications).where(eq(notifications.userId, outsideUser.id))).toEqual([]);
  });

  it("with an SBU's group counts only people still in the SBU, and needs the sharer to be in it", async () => {
    const page = await newPage();
    const sbu = await createSbuRow([readerUser, otherUser]);
    const group = await createGroupRow(sbu.id, [otherUser, adminUser]);
    await expect(share(author, page.id, { groupIds: [group.id] })).rejects.toMatchObject({ code: "not_found" });
    await share(reader, page.id, { groupIds: [group.id] });
    expect(await kinds(other)).toEqual(["share"]);
    expect(await kinds(admin)).toEqual([]);
    const find = (actor: Actor) => findShareTargets(db(), actor, { pageId: page.id, query: group.name });
    expect((await find(reader)).groups).toEqual([{ id: group.id, name: group.name }]);
    expect((await find(author)).groups).toEqual([]);
  });

  it("finds active people by name only, without email addresses or the sharer", async () => {
    const page = await newPage();
    const unique = randomUUID();
    const [found] = [await createUser({ name: `${unique} One` })];
    await createUser({ name: `${unique} Two`, status: "deactivated" });
    await createUser({ name: `${unique} Three`, status: "invited" });
    await db().update(users).set({ name: `${unique} Me` }).where(eq(users.id, readerUser.id));
    const find = (query: string) => findShareTargets(db(), reader, { pageId: page.id, query });
    expect((await find(unique.toUpperCase())).people).toEqual([{ id: found.id, name: `${unique} One` }]);
    expect((await find(found.email)).people).toEqual([]);
    expect(await find("a")).toEqual({ people: [], groups: [] });
    expect((await find("%%")).people).toEqual([]);
  });

  it("refuses nobody, too many, the sharer, and people or groups that can't be chosen, and sends nothing", async () => {
    const page = await newPage();
    const gone = await createUser({ status: "deactivated" });
    const many = Array.from({ length: 21 }, () => randomUUID());
    await expect(share(reader, page.id, {})).rejects.toMatchObject({ code: "validation_failed" });
    await expect(share(reader, page.id, { userIds: many })).rejects.toMatchObject({ code: "validation_failed" });
    for (const userIds of [[readerUser.id], [gone.id, otherUser.id], [randomUUID(), otherUser.id]]) {
      await expect(share(reader, page.id, { userIds })).rejects.toMatchObject({ code: "not_found" });
    }
    expect(await kinds(other)).toEqual([]);
  });

  it("repeated with one key sends once, and with other input is a conflict", async () => {
    const page = await newPage();
    const same = { key: key(), note: "secret note" };
    const to = { userIds: [otherUser.id, outsideUser.id] };
    const answers = await Promise.all([1, 2, 3].map(() => share(reader, page.id, to, same)));
    expect(new Set(answers.map((answer) => JSON.stringify(answer))).size).toBe(1);
    expect(await kinds(other)).toEqual(["share"]);
    await expect(share(reader, page.id, to, { ...same, note: "x" })).rejects.toMatchObject({ code: "conflict" });
    const stored = JSON.stringify([
      await db().select().from(idempotencyKeys),
      await db().select().from(outboxEvents),
      await db().select().from(auditEvents),
    ]);
    expect(stored).not.toContain("secret note");
  });

  it("of a page that was never published reaches only people who can edit it", async () => {
    const draft = await makePage(author, spaceId, { published: false });
    const answer = await share(author, draft.id, { userIds: [otherUser.id, readerUser.id] });
    expect(answer.withoutAccess.map(({ id }) => id)).toEqual([readerUser.id]);
    expect(await kinds(other)).toEqual(["share"]);
  });

  it("works in an archived space", async () => {
    const page = await newPage();
    await db().update(spaces).set({ status: "archived" }).where(eq(spaces.id, spaceId));
    await share(reader, page.id, { userIds: [otherUser.id] });
    expect(await kinds(other)).toEqual(["share"]);
  });

  it("offers a personal space's owner the access settings, and restrictions if there are any", async () => {
    const own = await createPersonalSpaceRow(authorUser);
    const page = await makePage(author, own.id);
    expect(await getShareOptions(db(), author, page.id)).toMatchObject({
      accessPath: `/spaces/${own.id}/settings`,
      restrictionsPath: undefined,
    });
    await restrict(page, "view", [{ userId: authorUser.id }]);
    const child = await makePage(author, own.id, { parentId: page.id });
    expect((await getShareOptions(db(), author, child.id)).restrictionsPath).toContain("/restrictions");
    const plain = await newPage();
    expect(await getShareOptions(db(), author, plain.id)).toMatchObject({ accessPath: undefined, restrictionsPath: undefined });
  });
});

describe("asking for another person's access", () => {
  const ask = (actor: Actor, pageId: string, userId = outsideUser.id) =>
    requestAccessFor(db(), actor, { pageId, userId, emailEnabled: false });

  it("tells the admins, says who asked, is audited and happens once", async () => {
    const page = await newPage();
    await Promise.all([ask(reader, page.id), ask(reader, page.id), ask(other, page.id)]);
    const requests = await listAccessRequests(db(), admin, spaceId);
    expect(requests).toHaveLength(1);
    expect(requests[0].requester).toBe("Olu Outside");
    expect(["Rae Reader", "Oto Other"]).toContain(requests[0].askedBy);
    expect(await list(admin)).toMatchObject([
      { kind: "access_requested", requester: "Olu Outside", title: page.title, path: `/spaces/${spaceId}/requests` },
    ]);
    expect((await auditOf(page.id)).filter((event) => event === "pages.access-requested-for")).toHaveLength(1);
    // Asked by the person themselves later: still the one request.
    await requestAccess(db(), outside, { spaceId, slug: page.slug, note: "", emailEnabled: false });
    expect(await listAccessRequests(db(), admin, spaceId)).toHaveLength(1);
  });

  it("does nothing for someone who has access, and refuses people who aren't active", async () => {
    const page = await newPage();
    const gone = await createUser({ status: "deactivated" });
    await ask(reader, page.id, otherUser.id);
    await expect(ask(reader, page.id, gone.id)).rejects.toMatchObject({ code: "not_found" });
    expect(await db().select().from(accessRequests).where(eq(accessRequests.pageId, page.id))).toEqual([]);
  });

  it("counts toward the asker's limit, not the other person's", async () => {
    const page = await newPage();
    await db().insert(accessRequests).values(
      await Promise.all(
        Array.from({ length: 20 }, async () => ({
          organizationId: page.organizationId,
          pageId: page.id,
          requesterUserId: (await createUser()).id,
          askedByUserId: readerUser.id,
          note: "",
        })),
      ),
    );
    await expect(ask(reader, page.id)).rejects.toMatchObject({ code: "conflict" });
    await ask(other, page.id);
    // Readers' own requests count too.
    const hidden = await newPage();
    await restrict(hidden, "view", [{ userId: authorUser.id }]);
    await requestAccess(db(), reader, { spaceId, slug: hidden.slug, note: "", emailEnabled: false });
    expect(await db().select().from(accessRequests).where(eq(accessRequests.pageId, hidden.id))).toEqual([]);
    expect(await listAccessRequests(db(), admin, spaceId)).toHaveLength(21);
  });

  it("asks the owner too when a restriction is in the way, and not the asker", async () => {
    const page = await newPage();
    await restrict(page, "view", [authorUser, otherUser].map(({ id }) => ({ userId: id })));
    await ask(other, page.id, readerUser.id);
    expect(await list(author)).toMatchObject([
      { kind: "access_requested", title: page.title, path: `/spaces/${spaceId}/pages/${page.slug}` },
    ]);
    // The admin can't view the page, so isn't told its title.
    const [notice] = await list(admin);
    expect(notice).toMatchObject({ kind: "access_requested", title: null });
    await ask(author, page.id, adminUser.id);
    expect(await kinds(author)).toEqual(["access_requested"]);
  });
});

it("a removed restriction tells the owner", async () => {
  const page = await newPage();
  const restriction = await restrict(page, "view", [{ userId: authorUser.id }]);
  await removeRestriction(db(), admin, { restrictionId: restriction.id, emailEnabled: true });
  expect(await list(author)).toMatchObject([{ kind: "restriction_removed", actor: "Ada Admin" }]);
  await sendMail();
  expect(mail).toMatchObject([{ to: authorUser.email, subject: expect.stringContaining("removed a restriction") }]);
});

describe("email", () => {
  it("goes at once, with the title, link and note, and never content", async () => {
    const page = await newPage();
    await change(page.id, "the content");
    await share(reader, page.id, { userIds: [otherUser.id] }, { note: "Look here", emailEnabled: true });
    await sendMail();
    expect(mail).toHaveLength(1);
    expect(mail[0]).toMatchObject({ to: otherUser.email, subject: `Rae Reader shared ${page.title} with you` });
    expect(mail[0].text).toContain(`/spaces/${spaceId}/pages/${page.slug}`);
    expect(mail[0].text).toContain("Look here");
    expect(mail[0].text).toContain("/account/notifications");
    expect(mail[0].text).not.toContain("the content");
    await again("notifications.email-due");
    await sendMail();
    expect(mail).toHaveLength(1);
    const stored = JSON.stringify([await db().select().from(outboxEvents), await db().select().from(auditEvents)]);
    for (const secret of [page.title, "Look here", otherUser.email, "the content"]) expect(stored).not.toContain(secret);
  });

  it("isn't queued while email is off", async () => {
    const page = await newPage();
    await share(reader, page.id, { userIds: [otherUser.id] });
    expect(await db().select().from(outboxEvents).where(eq(outboxEvents.event, "notifications.email-due"))).toEqual([]);
  });

  it("isn't sent once read, hidden, switched off, deactivated or a day late", async () => {
    const page = await newPage();
    const cases: [string, (user: User, actor: Actor, id: string) => Promise<unknown>][] = [
      ["read", (_user, actor, id) => openNotification(db(), actor, id)],
      ["hidden", (user) => db().execute(sql`delete from space_grants where user_id = ${user.id}`)],
      ["off", (_user, actor) => choose(actor, { share: false })],
      ["deactivated", (user) => db().update(users).set({ status: "deactivated" }).where(eq(users.id, user.id))],
      ["late", (_user, _actor, id) =>
        db().update(notifications).set({ emailDueAt: sql`clock_timestamp() - interval '25 hours'` }).where(eq(notifications.id, id))],
    ];
    for (const [, prevent] of cases) {
      const user = await createUser();
      const actor = await actorFor(user);
      await grant(spaceId, { type: "user", id: user.id }, "space.view");
      await share(reader, page.id, { userIds: [user.id] }, { emailEnabled: true });
      const [notice] = await list(actor);
      await prevent(user, actor, notice.id);
    }
    await sendMail();
    expect(mail).toEqual([]);
    expect(await db().select().from(outboxEvents).where(and(eq(outboxEvents.event, "notifications.email-due"), eq(outboxEvents.status, "delivered")))).toHaveLength(cases.length);
  });

  it("is tried again after a failure, with the title at that time", async () => {
    const page = await newPage();
    await share(reader, page.id, { userIds: [otherUser.id] }, { emailEnabled: true });
    failing = true;
    await sendMail();
    failing = false;
    await db().update(pages).set({ title: "Renamed since" }).where(eq(pages.id, page.id));
    await later();
    await sendMail();
    expect(mail.map(({ subject }) => subject)).toEqual(["Rae Reader shared Renamed since with you"]);
  });

  it("about published changes is off at first, waits, and covers the publishes in that time", async () => {
    const page = await newPage();
    await announce();
    await watch(reader, page.id);
    await watch(other, page.id);
    await choose(reader, { published: true });
    await change(page.id, "2");
    await announce(true);
    await sendMail();
    expect(mail).toEqual([]);
    const [waiting] = await db().select().from(outboxEvents).where(eq(outboxEvents.event, "notifications.email-due"));
    const minutes = (waiting.availableAt.getTime() - waiting.createdAt.getTime()) / 60_000;
    expect(minutes).toBeGreaterThan(14.9);
    expect(minutes).toBeLessThan(15.1);
    await change(page.id, "3");
    await announce(true);
    const queued = await db().select().from(outboxEvents).where(eq(outboxEvents.event, "notifications.email-due"));
    // One for each watcher, not for each publish.
    expect(queued).toHaveLength(2);
    await later();
    await sendMail();
    expect(mail.map(({ to }) => to)).toEqual([readerUser.email]);
    // Still unread, so a later publish is grouped in the app, with a new email.
    await change(page.id, "4");
    await announce(true);
    await later();
    await sendMail();
    expect(mail).toHaveLength(2);
    expect(await list(reader)).toHaveLength(1);
  });

  it("about published changes isn't sent once read", async () => {
    const page = await newPage();
    await announce();
    await watch(reader, page.id);
    await choose(reader, { published: true });
    await change(page.id, "2");
    await announce(true);
    await markAllRead(db(), reader);
    await later();
    await sendMail();
    expect(mail).toEqual([]);
  });

  it("goes at once for mentions and tasks", async () => {
    const page = await newPage();
    await announce();
    await name(page.id, naming([readerUser.id], [{ id: randomUUID(), assigneeId: otherUser.id }]));
    await announce(true);
    await sendMail();
    expect(mail.map(({ subject }) => subject).sort()).toEqual(
      [`Art Author gave you a task on ${page.title}`, `Art Author mentioned you on ${page.title}`].sort(),
    );
  });

  it("about an access request hides the title of a page the admin can't view", async () => {
    const page = await newPage("Very secret title");
    await restrict(page, "view", [{ userId: authorUser.id }]);
    await requestAccess(db(), reader, { spaceId, slug: page.slug, note: "my note", emailEnabled: true });
    await sendMail();
    const toAdmin = mail.find(({ to }) => to === adminUser.email)!;
    expect(`${toAdmin.subject}${toAdmin.text}`).not.toMatch(/very.secret.title|my note/i);
    expect(toAdmin.text).toContain(`/spaces/${spaceId}/requests`);
    expect(mail.find(({ to }) => to === authorUser.email)!.subject).toContain("Very secret title");
  });
});

describe("keeping and deleting", () => {
  it("lists 50 at a time, newest first", async () => {
    const page = await newPage();
    for (let i = 0; i < 53; i += 1) {
      await db().insert(notifications).values({
        organizationId: page.organizationId,
        userId: readerUser.id,
        kind: "share",
        pageId: page.id,
        actorUserId: authorUser.id,
        // Some at the same time.
        updatedAt: sql`clock_timestamp() - make_interval(secs => ${Math.floor(i / 2) * 10})`,
      });
    }
    const first = await listNotifications(db(), reader);
    const second = await listNotifications(db(), reader, { before: first.before });
    expect(first.notifications).toHaveLength(50);
    expect(second).toMatchObject({ before: undefined });
    const ids = [...first.notifications, ...second.notifications].map(({ id }) => id);
    expect(new Set(ids).size).toBe(53);
    // Another person's is no place to continue from.
    await share(author, page.id, { userIds: [otherUser.id] });
    await db().update(notifications).set({ updatedAt: sql`now() - interval '1 day'` }).where(eq(notifications.userId, otherUser.id));
    expect((await listNotifications(db(), other, { before: first.before })).notifications).toEqual([]);
  });

  it("deletes notices after 90 days, read or not", async () => {
    const page = await newPage();
    await share(reader, page.id, { userIds: [otherUser.id, authorUser.id] });
    await db().update(notifications).set({ updatedAt: sql`now() - interval '91 days'` }).where(eq(notifications.userId, otherUser.id));
    await db().update(notifications).set({ updatedAt: sql`now() - interval '89 days'` }).where(eq(notifications.userId, authorUser.id));
    await deleteOldNotifications(db());
    expect(await kinds(other)).toEqual([]);
    expect(await kinds(author)).toEqual(["share"]);
  });

  it("purging a page deletes its notices and watches", async () => {
    const page = await newPage();
    await watch(reader, page.id);
    await share(reader, page.id, { userIds: [otherUser.id] }, { emailEnabled: true });
    await requestAccessFor(db(), reader, { pageId: page.id, userId: outsideUser.id, emailEnabled: true });
    await trashPage(db(), other, { pageId: page.id, expectedVersion: (await pageRow(page.id)).version });
    await purgePage(db(), admin, { spaceId, pageId: page.id });
    expect(await db().select().from(notifications).where(eq(notifications.pageId, page.id))).toEqual([]);
    expect(await db().select().from(watches).where(eq(watches.pageId, page.id))).toEqual([]);
    await sendMail();
    expect(mail).toEqual([]);
  });

  it("anonymizing deletes a person's notices, watches and choices, and the notes they wrote", async () => {
    const boss = await actorFor(await createUser({ admin: true }));
    const page = await newPage();
    await watch(reader, page.id);
    await choose(reader, { share: false });
    await share(other, page.id, { userIds: [readerUser.id] });
    await share(reader, page.id, { userIds: [otherUser.id] }, { note: "written by Rae" });
    const hidden = await newPage();
    await restrict(hidden, "view", [{ userId: authorUser.id }]);
    await requestAccess(db(), reader, { spaceId, slug: hidden.slug, note: "", emailEnabled: false });
    await deactivateUser(db(), boss, readerUser.id);
    await anonymizeUser(db(), boss, readerUser.id);
    expect(await db().select().from(notifications).where(eq(notifications.userId, readerUser.id))).toEqual([]);
    expect(await watchRows(readerUser.id)).toEqual([]);
    expect(await db().select().from(notificationPreferences).where(eq(notificationPreferences.userId, readerUser.id))).toEqual([]);
    expect(await list(other)).toMatchObject([{ kind: "share", actor: "Former user", note: null }]);
    expect(await kinds(admin)).toEqual([]);
    expect(await db().select().from(notifications).where(and(isNotNull(notifications.note), eq(notifications.actorUserId, readerUser.id)))).toEqual([]);
  });

  it("a failed publish announces nothing and starts no watch", async () => {
    const page = await newPage();
    await announce();
    await db().delete(outboxEvents);
    await expect(publish(other, page.id)).rejects.toMatchObject({ code: "conflict" });
    expect(await db().select().from(outboxEvents)).toEqual([]);
    expect(await watchRows(otherUser.id)).toEqual([]);
  });
});
