import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";

import { getDatabase } from "@/db";
import { notifications, users, userSessions, watches } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import * as notificationModule from "@/modules/notifications/notifications";
import * as preferenceModule from "@/modules/notifications/preferences";
import * as sharingModule from "@/modules/notifications/sharing";
import * as watchingModule from "@/modules/notifications/watching";
import { DEFAULT_EMAIL } from "@/modules/notifications/notification-kinds";
import { trashPage } from "@/modules/pages/trash";
import type { Actor } from "@/modules/permissions/authorize";

import { actorFor, createUser } from "../../helpers/accounts";
import { key, makePage, restrict, type pageRow } from "../../helpers/pages";
import { createSbuRow, createSpaceRow, grant } from "../../helpers/spaces";

const db = () => getDatabase();

const who = [
  "anonymous",
  "deactivated editor",
  "ended session of editor",
  "organization admin",
  "no access",
  "reader",
  "commenter",
  "editor",
  "page owner",
  "editor excluded from viewing",
  "space admin",
  "space admin excluded from viewing",
] as const;
type Who = (typeof who)[number];
type Result = "allowed" | "unauthenticated" | "forbidden" | "not_found";
type Page = Awaited<ReturnType<typeof pageRow>>;

const signedOut: Who[] = ["anonymous", "deactivated editor", "ended session of editor"];
const outside: Who[] = ["organization admin", "no access"];
const excluded: Who[] = ["editor excluded from viewing", "space admin excluded from viewing"];
const admins: Who[] = ["space admin", "space admin excluded from viewing"];

const people = {} as Record<Who, Awaited<ReturnType<typeof createUser>>>;
const actors = {} as Record<Who, Actor | null>;
let spaceId: string;
let page: Page;
let draftOnly: Page;
let trashed: Page;

const hidden = (person: Who) => outside.includes(person) || excluded.includes(person);
const view = (person: Who): Result => (hidden(person) ? "not_found" : "allowed");
const viewDraft = (person: Who): Result =>
  hidden(person) || person === "reader" || person === "commenter" ? "not_found" : "allowed";
const viewSpace = (person: Who): Result => (outside.includes(person) ? "not_found" : "allowed");
const mayAct = (person: Who): Result =>
  admins.includes(person) || person === "page owner" ? "allowed" : "not_found";
const everyone = (): Result => "allowed";
const never = (): Result => "not_found";

/** A notice for the person running the command. */
async function noticeFor(
  actor: Actor | null,
  kind: "share" | "access_requested" | "published" = "share",
  on: Page = page,
) {
  const userId = actor?.userId ?? people.reader.id;
  const request =
    kind === "access_requested"
      ? (await db().execute<{ id: string }>(
          // Closed, so any number can be open for the page.
          `insert into access_requests (organization_id, page_id, requester_user_id, note, status, closed_by_user_id)
           values ('${on.organizationId}', '${on.id}', '${people["no access"].id}', '', 'dismissed', '${people.editor.id}') returning id`,
        ))[0].id
      : undefined;
  const [row] = await db()
    .insert(notifications)
    .values({
      organizationId: on.organizationId,
      userId,
      kind,
      pageId: on.id,
      actorUserId: people["no access"].id,
      accessRequestId: request,
      ...(kind === "published" && { firstVersion: 1, lastVersion: 1 }),
    })
    .returning();
  return row.id;
}

const share = (pageId: string) => ({
  pageId,
  userIds: [],
  groupIds: [],
  note: null,
  key: key(),
  emailEnabled: false,
});

// "allowed" means authorization passed. Arguments may then stop the command.
const operations: Record<string, { run: (actor: Actor | null) => Promise<unknown>; result: (person: Who) => Result }> = {
  listNotifications: { run: (a) => notificationModule.listNotifications(db(), a), result: everyone },
  countUnread: { run: (a) => notificationModule.countUnread(db(), a), result: everyone },
  openNotification: {
    run: async (a) => notificationModule.openNotification(db(), a, await noticeFor(a)),
    result: view,
  },
  "openNotification (access request)": {
    run: async (a) => notificationModule.openNotification(db(), a, await noticeFor(a, "access_requested")),
    result: mayAct,
  },
  "openNotification (never published)": {
    run: async (a) => notificationModule.openNotification(db(), a, await noticeFor(a, "share", draftOnly)),
    result: viewDraft,
  },
  "openNotification (trashed)": {
    run: async (a) => notificationModule.openNotification(db(), a, await noticeFor(a, "share", trashed)),
    result: never,
  },
  "openNotification (access request, trashed)": {
    run: async (a) => notificationModule.openNotification(db(), a, await noticeFor(a, "access_requested", trashed)),
    result: never,
  },
  "openNotification (another person's)": {
    run: async (a) =>
      notificationModule.openNotification(
        db(),
        a,
        await noticeFor(a?.userId === people.reader.id ? actors.editor : actors.reader),
      ),
    result: never,
  },
  markNotificationRead: {
    run: async (a) => notificationModule.markNotificationRead(db(), a, await noticeFor(a)),
    result: view,
  },
  "markNotificationRead (another person's)": {
    run: async (a) =>
      notificationModule.markNotificationRead(
        db(),
        a,
        await noticeFor(a?.userId === people.reader.id ? actors.editor : actors.reader),
      ),
    result: never,
  },
  markAllRead: { run: (a) => notificationModule.markAllRead(db(), a), result: everyone },
  getMyPreferences: { run: (a) => preferenceModule.getMyPreferences(db(), a), result: everyone },
  setMyPreferences: {
    run: (a) => preferenceModule.setMyPreferences(db(), a, { autoWatch: true, email: DEFAULT_EMAIL }),
    result: everyone,
  },
  getPageWatch: { run: (a) => watchingModule.getPageWatch(db(), a, page.id), result: view },
  "getPageWatch (missing)": { run: (a) => watchingModule.getPageWatch(db(), a, randomUUID()), result: never },
  "getPageWatch (trashed)": { run: (a) => watchingModule.getPageWatch(db(), a, trashed.id), result: never },
  setPageWatch: {
    run: (a) => watchingModule.setPageWatch(db(), a, { pageId: page.id, watching: true }),
    result: view,
  },
  "setPageWatch (never published)": {
    run: (a) => watchingModule.setPageWatch(db(), a, { pageId: draftOnly.id, watching: true }),
    result: viewDraft,
  },
  "setPageWatch (trashed)": {
    run: (a) => watchingModule.setPageWatch(db(), a, { pageId: trashed.id, watching: false }),
    result: never,
  },
  getSpaceWatch: { run: (a) => watchingModule.getSpaceWatch(db(), a, spaceId), result: viewSpace },
  setSpaceWatch: {
    run: (a) => watchingModule.setSpaceWatch(db(), a, { spaceId, watching: true }),
    result: viewSpace,
  },
  "setSpaceWatch (missing)": {
    run: (a) => watchingModule.setSpaceWatch(db(), a, { spaceId: randomUUID(), watching: true }),
    result: never,
  },
  listMyWatches: { run: (a) => watchingModule.listMyWatches(db(), a), result: everyone },
  findShareTargets: {
    run: (a) => sharingModule.findShareTargets(db(), a, { pageId: page.id, query: "test" }),
    result: view,
  },
  "findShareTargets (trashed)": {
    run: (a) => sharingModule.findShareTargets(db(), a, { pageId: trashed.id, query: "test" }),
    result: never,
  },
  getShareOptions: { run: (a) => sharingModule.getShareOptions(db(), a, page.id), result: view },
  "getShareOptions (missing)": { run: (a) => sharingModule.getShareOptions(db(), a, randomUUID()), result: never },
  // With nobody chosen it stops once authorized.
  sharePage: { run: (a) => sharingModule.sharePage(db(), a, share(page.id)), result: view },
  "sharePage (never published)": { run: (a) => sharingModule.sharePage(db(), a, share(draftOnly.id)), result: viewDraft },
  "sharePage (trashed)": { run: (a) => sharingModule.sharePage(db(), a, share(trashed.id)), result: never },
};

// For someone already authorized, and the hourly cleanup.
const notProtected = ["loadPreferences", "deleteOldNotifications"];

beforeAll(async () => {
  for (const name of who) people[name] = await createUser({ admin: name === "organization admin" });
  const sbu = await createSbuRow([], admins.map((name) => people[name]));
  spaceId = (await createSpaceRow(sbu.id)).id;
  const give = (name: Who, ...permissions: Parameters<typeof grant>[2][]) =>
    grant(spaceId, { type: "user", id: people[name].id }, ...permissions);
  await give("reader", "space.view");
  await give("commenter", "space.comment");
  for (const name of ["editor", "page owner", "editor excluded from viewing", "deactivated editor", "ended session of editor"] as const) {
    await give(name, "space.edit", "space.delete");
  }
  for (const name of who) actors[name] = name === "anonymous" ? null : await actorFor(people[name]);

  const owner = actors["page owner"]!;
  page = await makePage(owner, spaceId);
  draftOnly = await makePage(owner, spaceId, { published: false });
  trashed = await makePage(owner, spaceId);
  await trashPage(db(), owner, { pageId: trashed.id, expectedVersion: trashed.version });
  const others = who.filter((name) => !excluded.includes(name)).map((name) => ({ userId: people[name].id }));
  await restrict(page, "view", others);
  await restrict(draftOnly, "view", others);
  await db().update(users).set({ status: "deactivated" }).where(eq(users.id, people["deactivated editor"].id));
  await db().update(userSessions).set({ endedAt: new Date() }).where(eq(userSessions.id, actors["ended session of editor"]!.sessionId));
});

it("covers every exported operation", () => {
  const exported = [notificationModule, preferenceModule, sharingModule, watchingModule].flatMap((module) =>
    Object.entries(module)
      .filter(([, value]) => typeof value === "function")
      .map(([name]) => name),
  );
  const covered = new Set(Object.keys(operations).map((name) => name.split(" ")[0]));
  expect([...covered, ...notProtected].sort()).toEqual(exported.sort());
});

describe.each(who)("%s", (person) => {
  it.each(Object.keys(operations))("%s", async (name) => {
    const { run, result } = operations[name];
    let outcome: Result = "allowed";
    try {
      await run(actors[person]);
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      if (error.code !== "validation_failed") outcome = error.code as Result;
    }
    expect(outcome).toBe(signedOut.includes(person) ? "unauthenticated" : result(person));
  });
});

describe.each(who.filter((name) => !signedOut.includes(name)))("%s", (person) => {
  it("lists and counts exactly the notices they may see", async () => {
    const actor = actors[person]!;
    await db().delete(notifications).where(eq(notifications.userId, actor.userId));
    const expected: string[] = [];
    for (const [kind, on, rule] of [
      ["share", page, view],
      ["published", page, view],
      ["access_requested", page, mayAct],
      ["share", draftOnly, viewDraft],
      ["share", trashed, never],
      ["access_requested", trashed, never],
    ] as const) {
      const id = await noticeFor(actor, kind, on);
      if (rule(person) === "allowed") expected.push(id);
    }
    const { notifications: listed } = await notificationModule.listNotifications(db(), actor);
    expect(listed.map(({ id }) => id).sort()).toEqual([...expected].sort());
    expect(await notificationModule.countUnread(db(), actor)).toBe(expected.length);
    // A title only for those who can view the page.
    for (const notice of listed) expect(notice.title !== null).toBe(view(person) === "allowed");

    await notificationModule.markAllRead(db(), actor);
    expect(await notificationModule.countUnread(db(), actor)).toBe(0);
    const unread = await db().select().from(notifications).where(eq(notifications.userId, actor.userId));
    expect(unread.filter(({ readAt }) => readAt === null)).toHaveLength(6 - expected.length);
  });

  it("lists only the watched pages and spaces they can view", async () => {
    const actor = actors[person]!;
    await db().delete(watches).where(eq(watches.userId, actor.userId));
    const values = { organizationId: page.organizationId, userId: actor.userId, state: "watching" as const };
    await db().insert(watches).values([
      { ...values, pageId: page.id },
      { ...values, pageId: draftOnly.id },
      { ...values, pageId: trashed.id },
      { ...values, spaceId },
    ]);
    const list = await watchingModule.listMyWatches(db(), actor);
    const expected = [
      ...(view(person) === "allowed" ? [page.id] : []),
      ...(viewDraft(person) === "allowed" ? [draftOnly.id] : []),
    ];
    expect(list.pages.map(({ id }) => id).sort()).toEqual(expected.sort());
    expect(list.spaces).toHaveLength(viewSpace(person) === "allowed" ? 1 : 0);
  });
});

it("hidden, missing and trashed pages, and another's notice, give exactly the same error", async () => {
  const errors = new Set<string>();
  const record = (work: Promise<unknown>) =>
    work.then(
      () => errors.add("none"),
      (error: AppError) => errors.add(`${error.name} ${error.code} ${error.message}`),
    );
  const actor = actors["editor excluded from viewing"];
  for (const id of [page.id, trashed.id, randomUUID()]) {
    await record(watchingModule.getPageWatch(db(), actor, id));
    await record(sharingModule.sharePage(db(), actor, share(id)));
  }
  for (const id of [await noticeFor(actor), await noticeFor(actors.reader), randomUUID()]) {
    await record(notificationModule.openNotification(db(), actor, id));
  }
  expect([...errors]).toEqual(["AppError not_found Not found or no access."]);
  const [foreign] = await db()
    .select()
    .from(notifications)
    .where(and(eq(notifications.userId, people.reader.id), eq(notifications.pageId, page.id)));
  expect(foreign).toBeDefined();
});
