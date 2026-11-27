import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";

import { getDatabase } from "@/db";
import { auditEvents, notifications, outboxEvents, pages, pageTasks, spaces } from "@/db/schema";
import { dispatchOutbox } from "@/infrastructure/outbox/dispatch-outbox";
import { createAnnouncementHandlers } from "@/modules/notifications/announce";
import { notificationEventDefinitions } from "@/modules/notifications/notification-events";
import { listNotifications } from "@/modules/notifications/notifications";
import { listMyPageRequests, requestAccess } from "@/modules/pages/access-requests";
import type { PageContent } from "@/modules/pages/content";
import { copyPage, getPage } from "@/modules/pages/pages";
import { listMyTasks, rebuildAllTasks } from "@/modules/pages/tasks";
import { purgePage, restorePage, trashPage } from "@/modules/pages/trash";
import {
  clearVerification,
  getVerification,
  markPageOutdated,
  queueVerificationReminders,
  verifyPage,
} from "@/modules/pages/verification";
import { addDays, addMonths, utcToday } from "@/modules/pages/verification-rules";
import type { Actor } from "@/modules/permissions/authorize";
import { search } from "@/modules/search/search";
import { restoreVersion } from "@/modules/versions/restore";

import { actorFor, auditOf, createUser } from "../../helpers/accounts";
import { key, makePage, pageRow, publish, restrict, write } from "../../helpers/pages";
import { createSbuRow, createSpaceRow, grant } from "../../helpers/spaces";

const db = () => getDatabase();
type User = Awaited<ReturnType<typeof createUser>>;

let spaceId: string;
let ownerUser: User;
let otherUser: User;
let readerUser: User;
let owner: Actor;
let other: Actor;
let reader: Actor;

const p = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
const doc = (...content: unknown[]) => ({ type: "doc", content }) as PageContent;
const task = (text: string, attrs: { checked?: boolean; assigneeId?: string; due?: string; id?: string }, ...inner: unknown[]) => ({
  type: "taskItem",
  attrs: { checked: false, ...attrs },
  content: [p(text), ...inner],
});
const tasks = (...items: unknown[]) => ({ type: "taskList", content: items });

beforeEach(async () => {
  await db().delete(outboxEvents);
  [ownerUser, otherUser, readerUser] = await Promise.all(
    ["Owen Owner", "Ola Other", "Rio Reader"].map((name) => createUser({ name })),
  );
  [owner, other, reader] = await Promise.all([ownerUser, otherUser, readerUser].map(actorFor));
  spaceId = (await createSpaceRow((await createSbuRow()).id)).id;
  await grant(spaceId, { type: "user", id: ownerUser.id }, "space.administer");
  await grant(spaceId, { type: "user", id: otherUser.id }, "space.edit");
  await grant(spaceId, { type: "user", id: readerUser.id }, "space.view");
});

/** As the worker does. */
async function remind(today?: string) {
  await queueVerificationReminders(db(), { today });
  await dispatchOutbox(db(), notificationEventDefinitions, createAnnouncementHandlers(db(), false), {
    events: ["notifications.verification-due"],
  });
}

async function reminders(user: User) {
  return db()
    .select()
    .from(notifications)
    .where(and(eq(notifications.userId, user.id), eq(notifications.kind, "verification_due")));
}

async function shown(actor: Actor, page: { slug: string }) {
  const result = await getPage(db(), actor, { spaceId, slug: page.slug });
  if ("redirectTo" in result) throw new Error("Redirected");
  return result;
}

describe("verification (2.9, 2.14)", () => {
  it("verifies, marks Outdated and clears, without a version, audited without the reason", async () => {
    const page = await makePage(owner, spaceId);
    const until = addDays(utcToday(), 40);
    await verifyPage(db(), other, { pageId: page.id, validUntil: until });
    let row = await pageRow(page.id);
    expect(row).toMatchObject({ verificationStatus: "verified", verifiedByUserId: otherUser.id, validUntil: until });
    expect(row.currentVersion).toBe(page.currentVersion);
    expect((await shown(reader, page)).verification).toMatchObject({ state: "verified", by: "Ola Other", validUntil: until });

    await markPageOutdated(db(), owner, { pageId: page.id, reason: "See the new policy zqxreason" });
    row = await pageRow(page.id);
    expect(row).toMatchObject({ verificationStatus: "outdated", validUntil: null, outdatedReason: "See the new policy zqxreason" });
    expect((await shown(reader, page)).verification.state).toBe("outdated");

    await clearVerification(db(), owner, { pageId: page.id });
    expect((await pageRow(page.id)).verificationStatus).toBeNull();
    expect(await auditOf(page.id)).toEqual(
      expect.arrayContaining(["pages.verified", "pages.marked-outdated", "pages.verification-cleared"]),
    );
    const details = await db().select({ details: auditEvents.details }).from(auditEvents).where(eq(auditEvents.targetId, page.id));
    expect(JSON.stringify(details)).not.toContain("zqxreason");
  });

  it("refuses dates outside tomorrow to 3 years ahead, and readers", async () => {
    const page = await makePage(owner, spaceId);
    const today = utcToday();
    for (const validUntil of [today, addDays(today, -1), addDays(addMonths(today, 36), 1), "2027-02-30"]) {
      await expect(verifyPage(db(), owner, { pageId: page.id, validUntil })).rejects.toMatchObject({ code: "validation_failed" });
    }
    await verifyPage(db(), owner, { pageId: page.id, validUntil: addDays(today, 1) });
    await verifyPage(db(), owner, { pageId: page.id, validUntil: addMonths(today, 36) });
    await expect(verifyPage(db(), reader, { pageId: page.id, validUntil: addDays(today, 9) })).rejects.toMatchObject({ code: "forbidden" });
  });

  it("shows Needs review from the day after the date, and publishing doesn't extend it", async () => {
    const page = await makePage(owner, spaceId);
    await verifyPage(db(), owner, { pageId: page.id, validUntil: addDays(utcToday(), 5) });
    await db().update(pages).set({ validUntil: utcToday() }).where(eq(pages.id, page.id));
    expect((await shown(reader, page)).verification.state).toBe("verified");
    await db().update(pages).set({ validUntil: addDays(utcToday(), -1) }).where(eq(pages.id, page.id));
    expect((await shown(reader, page)).verification.state).toBe("needs_review");
    await write(owner, page.id, doc(p("Changed")));
    await publish(owner, page.id);
    expect((await pageRow(page.id)).validUntil).toBe(addDays(utcToday(), -1));
    expect((await shown(reader, page)).verification.state).toBe("needs_review");
  });

  it("changes the owner to someone who can edit, who then gets access requests (C1)", async () => {
    const page = await makePage(owner, spaceId);
    const until = addDays(utcToday(), 30);
    await expect(verifyPage(db(), owner, { pageId: page.id, validUntil: until, ownerUserId: readerUser.id })).rejects.toMatchObject({ code: "validation_failed" });
    await verifyPage(db(), owner, { pageId: page.id, validUntil: until, ownerUserId: otherUser.id });
    expect((await pageRow(page.id)).ownerUserId).toBe(otherUser.id);
    expect(await auditOf(page.id)).toContain("pages.owner-changed");
    expect((await getVerification(db(), other, page.id)).owner).toMatchObject({ id: otherUser.id, canEdit: true });

    // Requests on a restricted page go to its owner, now the new one.
    const restricted = await pageRow(page.id);
    await restrict(restricted, "view", [{ userId: ownerUser.id }, { userId: otherUser.id }]);
    await requestAccess(db(), reader, { spaceId, slug: page.slug, note: "", emailEnabled: false });
    expect(await listMyPageRequests(db(), other, page.id)).toHaveLength(1);
    expect(await listMyPageRequests(db(), owner, page.id)).toEqual([]);
  });

  it("refuses a page never published, and an archived space", async () => {
    const draft = await makePage(owner, spaceId, { published: false });
    await expect(verifyPage(db(), owner, { pageId: draft.id, validUntil: addDays(utcToday(), 9) })).rejects.toMatchObject({ code: "conflict" });
    const page = await makePage(owner, spaceId);
    await db().update(spaces).set({ status: "archived" }).where(eq(spaces.id, spaceId));
    await expect(verifyPage(db(), owner, { pageId: page.id, validUntil: addDays(utcToday(), 9) })).rejects.toMatchObject({ code: "forbidden" });
  });

  it("a copy starts unverified, and trash and restore keep the state (D7)", async () => {
    const page = await makePage(owner, spaceId);
    await verifyPage(db(), owner, { pageId: page.id, validUntil: addDays(utcToday(), 9) });
    const { id } = await copyPage(db(), owner, { pageId: page.id, parentId: null, withChildren: false, key: key() });
    expect((await pageRow(id)).verificationStatus).toBeNull();
    expect((await pageRow(id)).ownerUserId).toBe(ownerUser.id);
    await trashPage(db(), owner, { pageId: page.id, expectedVersion: (await pageRow(page.id)).version });
    await restorePage(db(), owner, { spaceId, pageId: page.id });
    expect((await pageRow(page.id)).verificationStatus).toBe("verified");
  });
});

describe("reminders (D6)", () => {
  it("reminds the owner once per date, 14 days ahead", async () => {
    const page = await makePage(owner, spaceId);
    const today = utcToday();
    await verifyPage(db(), other, { pageId: page.id, validUntil: addDays(today, 20) });
    await remind();
    expect(await reminders(ownerUser)).toHaveLength(0);
    await remind(addDays(today, 6));
    await remind(addDays(today, 7));
    expect(await reminders(ownerUser)).toHaveLength(1);
    expect(await reminders(otherUser)).toHaveLength(0);
    const [notice] = (await listNotifications(db(), owner)).notifications;
    expect(notice).toMatchObject({ kind: "verification_due" });

    // Verified again for a later date: reminded again when that comes near.
    await verifyPage(db(), other, { pageId: page.id, validUntil: addDays(today, 60) });
    await remind(addDays(today, 30));
    expect(await reminders(ownerUser)).toHaveLength(1);
    await remind(addDays(today, 46));
    expect(await reminders(ownerUser)).toHaveLength(2);
  });

  it("reminds nobody about trashed pages, archived spaces, or owners who can't edit", async () => {
    const today = utcToday();
    const trashed = await makePage(owner, spaceId);
    const excluded = await makePage(owner, spaceId);
    const stale = await makePage(owner, spaceId);
    for (const page of [trashed, excluded, stale]) await verifyPage(db(), owner, { pageId: page.id, validUntil: addDays(today, 3) });
    await trashPage(db(), owner, { pageId: trashed.id, expectedVersion: (await pageRow(trashed.id)).version });
    await restrict(await pageRow(excluded.id), "edit", [{ userId: otherUser.id }]);
    // Queued, then marked Outdated before delivery.
    await queueVerificationReminders(db());
    await markPageOutdated(db(), owner, { pageId: stale.id, reason: null });
    await remind();
    expect(await reminders(ownerUser)).toHaveLength(0);

    const archived = await makePage(owner, spaceId);
    await verifyPage(db(), owner, { pageId: archived.id, validUntil: addDays(today, 3) });
    await db().update(spaces).set({ status: "archived" }).where(eq(spaces.id, spaceId));
    await remind();
    expect(await reminders(ownerUser)).toHaveLength(0);
  });
});

describe("tasks (3.4, D8, D9)", () => {
  it("collects tasks from the current version, rebuilt on publish and restore", async () => {
    const page = await makePage(owner, spaceId);
    await write(
      owner,
      page.id,
      doc(
        tasks(
          task("Write the plan", { assigneeId: readerUser.id, due: "2030-05-01" }, tasks(task("Nested step", { assigneeId: readerUser.id }))),
          task("Done already", { assigneeId: readerUser.id, checked: true }),
          task("Nobody's", {}),
        ),
      ),
    );
    await publish(owner, page.id);
    const open = await listMyTasks(db(), reader);
    expect(open.map(({ text }) => text)).toEqual(["Write the plan", "Nested step"]);
    expect(open[0]).toMatchObject({ due: "2030-05-01", canEdit: false, title: page.title });
    expect((await listMyTasks(db(), reader, { done: true })).map(({ text }) => text)).toEqual(["Done already"]);
    expect(await db().select().from(pageTasks).where(eq(pageTasks.pageId, page.id))).toHaveLength(4);

    await write(owner, page.id, doc(p("No tasks now")));
    await publish(owner, page.id);
    expect(await listMyTasks(db(), reader)).toEqual([]);
    await restoreVersion(db(), owner, { pageId: page.id, number: 2, note: null, confirmedUserIds: [], key: key() });
    expect((await listMyTasks(db(), reader)).map(({ text }) => text)).toEqual(["Write the plan", "Nested step"]);
  });

  it("drafts don't count, restriction and trash hide tasks, and purging removes them", async () => {
    const page = await makePage(owner, spaceId);
    await write(owner, page.id, doc(tasks(task("Draft only", { assigneeId: readerUser.id }))));
    expect(await listMyTasks(db(), reader)).toEqual([]);
    await publish(owner, page.id);
    expect(await listMyTasks(db(), reader)).toHaveLength(1);
    await restrict(await pageRow(page.id), "view", [{ userId: ownerUser.id }]);
    expect(await listMyTasks(db(), reader)).toEqual([]);
    await trashPage(db(), owner, { pageId: page.id, expectedVersion: (await pageRow(page.id)).version });
    await purgePage(db(), owner, { spaceId, pageId: page.id });
    expect(await db().select().from(pageTasks).where(eq(pageTasks.pageId, page.id))).toEqual([]);
  });

  it("are rebuilt from stored versions, as after an upgrade", async () => {
    const page = await makePage(owner, spaceId);
    await write(owner, page.id, doc(tasks(task("Rebuilt", { assigneeId: readerUser.id }))));
    await publish(owner, page.id);
    await db().delete(pageTasks).where(eq(pageTasks.pageId, page.id));
    expect(await listMyTasks(db(), reader)).toEqual([]);
    await rebuildAllTasks(db());
    await rebuildAllTasks(db());
    expect((await listMyTasks(db(), reader)).map(({ text }) => text)).toEqual(["Rebuilt"]);
  });
});

describe("search (8.2, 8.3, D18, D19)", () => {
  it("filters by state, and Verified rises and Outdated sinks below title matches", async () => {
    const word = `zqx${randomUUID().replaceAll("-", "").slice(0, 10)}`;
    const make = async (title: string) => {
      const page = await makePage(owner, spaceId, { title, published: false });
      await write(owner, page.id, doc(p(`${word} and some more words here`)));
      await publish(owner, page.id);
      return pageRow(page.id);
    };
    const plain = await make(`Plain ${randomUUID()}`);
    const outdated = await make(`Outdated ${randomUUID()}`);
    const verified = await make(`Verified ${randomUUID()}`);
    const review = await make(`Review ${randomUUID()}`);
    const titled = await make(`${word} in the title`);
    await markPageOutdated(db(), owner, { pageId: outdated.id, reason: null });
    await markPageOutdated(db(), owner, { pageId: titled.id, reason: null });
    await verifyPage(db(), owner, { pageId: verified.id, validUntil: addDays(utcToday(), 9) });
    await verifyPage(db(), owner, { pageId: review.id, validUntil: addDays(utcToday(), 9) });
    await db().update(pages).set({ validUntil: addDays(utcToday(), -1) }).where(eq(pages.id, review.id));

    const ids = async (verification?: "verified" | "needs_review" | "outdated" | "none") =>
      (await search(db(), reader, { query: word, kinds: ["page"], verification })).results.map(({ pageId }) => pageId);
    const all = await ids();
    // An Outdated title match still comes first. Verified rises, Outdated sinks.
    expect(all[0]).toBe(titled.id);
    expect(all.indexOf(verified.id)).toBeLessThan(all.indexOf(plain.id));
    expect(all.indexOf(plain.id)).toBeLessThan(all.indexOf(outdated.id));
    expect(await ids("verified")).toEqual([verified.id]);
    expect(await ids("needs_review")).toEqual([review.id]);
    expect((await ids("outdated")).sort()).toEqual([outdated.id, titled.id].sort());
    expect(await ids("none")).toEqual([plain.id]);
    const [shownResult] = (await search(db(), reader, { query: word, kinds: ["page"], verification: "verified" })).results;
    expect(shownResult.verification).toBe("verified");
  });
});
