import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";

import { getDatabase } from "@/db";
import { pages, users, userSessions } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import * as homeModule from "@/modules/home/home";
import * as profileModule from "@/modules/organization/profiles";
import type { PageContent } from "@/modules/pages/content";
import * as taskModule from "@/modules/pages/tasks";
import * as verificationModule from "@/modules/pages/verification";
import { addDays, utcToday } from "@/modules/pages/verification-rules";
import type { Actor } from "@/modules/permissions/authorize";
import { search } from "@/modules/search/search";
import { setSpaceWatch } from "@/modules/notifications/watching";

import { actorFor, createUser } from "../../helpers/accounts";
import { parts, testDisk } from "../../helpers/files";
import { makePage, pageRow, publish, restrict, write } from "../../helpers/pages";
import { createSbuRow, createSpaceRow, grant } from "../../helpers/spaces";

const db = () => getDatabase();

const who = [
  "anonymous",
  "deactivated sbu admin",
  "ended session of sbu admin",
  "organization admin",
  "no access",
  "other sbu admin",
  "reader",
  "editor",
  "editor excluded from viewing",
  "space admin",
  "sbu admin",
] as const;
type Who = (typeof who)[number];
type Result = "allowed" | "unauthenticated" | "forbidden" | "not_found";

const signedOut: Who[] = ["anonymous", "deactivated sbu admin", "ended session of sbu admin"];
const outside: Who[] = ["organization admin", "no access", "other sbu admin"];
const editors: Who[] = ["editor", "editor excluded from viewing", "space admin", "sbu admin"];

const actors = {} as Record<Who, Actor | null>;
const people = {} as Record<Who, Awaited<ReturnType<typeof createUser>>>;
let spaceId: string;
let hidden: Awaited<ReturnType<typeof pageRow>>;
let visible: Awaited<ReturnType<typeof pageRow>>;
let unpublished: Awaited<ReturnType<typeof pageRow>>;
let withPhoto: Awaited<ReturnType<typeof createUser>>;
/** Publishes, so that everyone checked sees the changes as someone else's. */
let publisher: Awaited<ReturnType<typeof createUser>>;
const secret = "zqxhomesecret";

const always = (): Result => "allowed";
const only =
  (...allowed: Who[]) =>
  (person: Who): Result =>
    allowed.includes(person) ? "allowed" : "forbidden";
/** The restricted page: hidden from the reader and the excluded editor alike. */
const editHidden = (person: Who): Result =>
  ["editor", "space admin", "sbu admin"].includes(person) ? "allowed" : "not_found";
/** A page anyone in the space can view: readers are refused. */
const editVisible = (person: Who): Result =>
  editors.includes(person) ? "allowed" : person === "reader" ? "forbidden" : "not_found";
/** A page never published is seen by editors only. */
const editUnpublished = (person: Who): Result => (editors.includes(person) ? "allowed" : "not_found");

const services = () => ({ storage: testDisk(), scanner: undefined });

// "allowed" means authorization passed. Arguments then make the command stop with a conflict or an
// invalid request, or change nothing.
const operations: Record<string, { run: (actor: Actor | null) => Promise<unknown>; result: (person: Who) => Result }> = {
  "getVerification (restricted page)": { run: (a) => verificationModule.getVerification(db(), a, hidden.id), result: editHidden },
  "getVerification (visible page)": { run: (a) => verificationModule.getVerification(db(), a, visible.id), result: editVisible },
  "verifyPage (visible page, too far ahead)": {
    run: (a) => verificationModule.verifyPage(db(), a, { pageId: visible.id, validUntil: "2999-01-01" }),
    result: editVisible,
  },
  "getVerification (missing page)": { run: (a) => verificationModule.getVerification(db(), a, randomUUID()), result: () => "not_found" },
  // A date in the past, so nothing changes.
  "verifyPage (restricted page)": {
    run: (a) => verificationModule.verifyPage(db(), a, { pageId: hidden.id, validUntil: "2000-01-01" }),
    result: editHidden,
  },
  "verifyPage (never published)": {
    run: (a) => verificationModule.verifyPage(db(), a, { pageId: unpublished.id, validUntil: addDays(utcToday(), 30) }),
    result: editUnpublished,
  },
  "markPageOutdated (never published)": {
    run: (a) => verificationModule.markPageOutdated(db(), a, { pageId: unpublished.id, reason: null }),
    result: editUnpublished,
  },
  // It has no tag, so nothing changes.
  "clearVerification (never published)": {
    run: (a) => verificationModule.clearVerification(db(), a, { pageId: unpublished.id }),
    result: editUnpublished,
  },
  listMyTasks: { run: (a) => taskModule.listMyTasks(db(), a), result: always },
  "listMyTasks (done)": { run: (a) => taskModule.listMyTasks(db(), a, { done: true }), result: always },
  getHome: { run: (a) => homeModule.getHome(db(), a), result: always },
  "getHome (more)": { run: (a) => homeModule.getHome(db(), a, { more: "watched" }), result: always },
  getProfile: { run: (a) => profileModule.getProfile(db(), a, people.editor.id), result: always },
  "getProfile (deactivated)": { run: (a) => profileModule.getProfile(db(), a, people["deactivated sbu admin"].id), result: always },
  "getProfile (missing)": { run: (a) => profileModule.getProfile(db(), a, randomUUID()), result: () => "not_found" },
  // The title each person has already: none.
  setMyTitle: { run: (a) => profileModule.setMyTitle(db(), a, null), result: always },
  // Not an image, so it is refused.
  setMyPhoto: { run: (a) => profileModule.setMyPhoto(db(), services(), a, parts("plain text")), result: always },
  // None to remove.
  removeMyPhoto: { run: (a) => profileModule.removeMyPhoto(db(), a), result: always },
  "removeProfileItem (title)": {
    run: (a) => profileModule.removeProfileItem(db(), a, { userId: people.reader.id, item: "title" }),
    result: only("organization admin"),
  },
  "removeProfileItem (photo)": {
    run: (a) => profileModule.removeProfileItem(db(), a, { userId: people.reader.id, item: "photo" }),
    result: only("organization admin"),
  },
  openPhoto: { run: (a) => profileModule.openPhoto(db(), a, withPhoto.id), result: always },
  "openPhoto (none)": { run: (a) => profileModule.openPhoto(db(), a, people.reader.id), result: () => "not_found" },
};

// Parts of commands, given an authorized transaction, and work with no actor.
const notProtected = ["photoPath", "queueVerificationReminders", "rebuildAllTasks"];
const partsOfCommands = [
  "loadVerification",
  "announceVerificationDue",
  "refreshPageTasks",
  "deletePageTasks",
  "listTasksFor",
  "forgetProfile",
];

const p = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
const task = (text: string, assigneeId: string) => ({
  type: "taskList",
  content: [{ type: "taskItem", attrs: { checked: false, assigneeId, due: "2030-01-01" }, content: [p(text)] }],
});
const doc = (...content: unknown[]) => ({ type: "doc", content }) as PageContent;

beforeAll(async () => {
  for (const name of who) people[name] = await createUser({ admin: name === "organization admin", name: `Homer ${name}` });
  const sbuAdmins = who.filter((name) => name.includes("sbu admin") && name !== "other sbu admin").map((name) => people[name]);
  const sbu = await createSbuRow([], sbuAdmins);
  await createSbuRow([], [people["other sbu admin"]]);
  spaceId = (await createSpaceRow(sbu.id)).id;
  await grant(spaceId, { type: "user", id: people.reader.id }, "space.view");
  await grant(spaceId, { type: "user", id: people.editor.id }, "space.edit");
  await grant(spaceId, { type: "user", id: people["editor excluded from viewing"].id }, "space.edit");
  await grant(spaceId, { type: "user", id: people["space admin"].id }, "space.administer");
  publisher = await createUser({ name: "Homer publisher" });
  await grant(spaceId, { type: "user", id: publisher.id }, "space.edit");
  const publishing = await actorFor(publisher);
  for (const name of who) actors[name] = name === "anonymous" ? null : await actorFor(people[name]);

  const author = actors.editor!;
  visible = await makePage(author, spaceId, { title: `Visible ${randomUUID()}` });
  hidden = await makePage(author, spaceId, { title: `Hidden ${secret}` });
  unpublished = await makePage(author, spaceId, { title: `Unpublished ${randomUUID()}`, published: false });
  // Every person in the organization gets a task on both, and both are watched by everyone who can.
  const everyone = who.filter((name) => name !== "anonymous");
  for (const page of [visible, hidden]) {
    await write(author, page.id, doc(p(`Words ${page.title}`), ...everyone.map((name) => task(`Task on ${page.title}`, people[name].id))));
  }
  for (const name of everyone) {
    const actor = actors[name];
    if (!actor) continue;
    await setSpaceWatch(db(), actor, { spaceId, watching: true }).catch(() => undefined);
  }
  // Published by someone else than the readers, and verified, before restricting.
  await publish(publishing, visible.id);
  await publish(publishing, hidden.id);
  for (const page of [visible, hidden]) {
    await verificationModule.verifyPage(db(), author, { pageId: page.id, validUntil: addDays(utcToday(), 7) });
  }
  await db().update(pages).set({ ownerUserId: people.reader.id }).where(eq(pages.id, visible.id));
  hidden = await pageRow(hidden.id);
  visible = await pageRow(visible.id);
  unpublished = await pageRow(unpublished.id);
  const everyoneBut = (...names: Who[]) => who.filter((name) => !names.includes(name)).map((name) => ({ userId: people[name].id }));
  await restrict(hidden, "view", everyoneBut("editor excluded from viewing", "reader"));

  withPhoto = await createUser({ name: "Photo Person" });
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64",
  );
  await profileModule.setMyPhoto(db(), services(), await actorFor(withPhoto), parts(png));

  await db().update(users).set({ status: "deactivated" }).where(eq(users.id, people["deactivated sbu admin"].id));
  await db().update(userSessions).set({ endedAt: new Date() }).where(eq(userSessions.id, actors["ended session of sbu admin"]!.sessionId));
});

it("covers every exported operation", () => {
  const exported = [verificationModule, taskModule, homeModule, profileModule].flatMap((module) =>
    Object.entries(module)
      .filter(([, value]) => typeof value === "function")
      .map(([name]) => name),
  );
  const covered = new Set(Object.keys(operations).map((name) => name.split(" ")[0]));
  expect([...covered, ...notProtected, ...partsOfCommands].sort()).toEqual(exported.sort());
});

describe.each(who)("%s", (person) => {
  it.each(Object.keys(operations))("%s", async (name) => {
    const { run, result } = operations[name];
    let outcome: Result = "allowed";
    try {
      await run(actors[person]);
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      if (error.code !== "conflict" && error.code !== "validation_failed") outcome = error.code as Result;
    }
    expect(outcome).toBe(signedOut.includes(person) ? "unauthenticated" : result(person));
  });
});

it("changed no verification while checking", async () => {
  expect((await pageRow(hidden.id)).validUntil).toBe(hidden.validUntil);
  expect((await pageRow(unpublished.id)).verificationStatus).toBeNull();
});

const signedIn = who.filter((name) => !signedOut.includes(name));
/** Who may view the restricted page. */
const seesHidden = (person: Who) => ["editor", "space admin", "sbu admin"].includes(person);
const inSpace = (person: Who) => !outside.includes(person);

it.each(signedIn)("%s sees in tasks, home, profiles and search only what they may view", async (person) => {
  const actor = actors[person];
  const tasks = await taskModule.listMyTasks(db(), actor);
  const home = await homeModule.getHome(db(), actor);
  const profile = await profileModule.getProfile(db(), actor, publisher.id);
  if (profile.anonymized) throw new Error("Anonymized");
  const found = await search(db(), actor, { query: secret, verification: "verified" });

  const has = (items: { title: string }[], match: string) => items.some(({ title }) => title.includes(match));
  expect(has(tasks, secret), "tasks").toBe(seesHidden(person));
  expect(has(tasks, visible.title), "tasks").toBe(inSpace(person));
  expect(has(home.tasks, secret), "home tasks").toBe(seesHidden(person));
  expect(has(home.watched, secret), "watched").toBe(seesHidden(person));
  expect(has(profile.recentWork, secret), "recent work").toBe(seesHidden(person));
  expect(has(profile.recentWork, visible.title), "recent work").toBe(inSpace(person));
  expect(found.results.some(({ title }) => title.includes(secret)), "search").toBe(seesHidden(person));
  expect(found.results.every(({ verification }) => verification === "verified")).toBe(true);
  // The reader owns the visible page but can't edit it, so it isn't theirs to review.
  expect(home.review.map(({ id }) => id)).toEqual(person === "editor" ? [hidden.id] : []);
  expect(JSON.stringify({ tasks, home, profile, found }).includes(secret)).toBe(seesHidden(person));
});

it("an organization admin gets no content from home, tasks or profiles", async () => {
  const admin = actors["organization admin"];
  const home = await homeModule.getHome(db(), admin);
  expect([...home.tasks, ...home.review, ...home.drafts, ...home.watched]).toEqual([]);
  const profile = await profileModule.getProfile(db(), admin, publisher.id);
  if (profile.anonymized) throw new Error("Anonymized");
  expect(profile.recentWork).toEqual([]);
});

it("hidden and missing pages give exactly the same error", async () => {
  const errors = new Set<string>();
  const record = (work: () => Promise<unknown>) =>
    work().then(
      () => errors.add("none"),
      (error: AppError) => errors.add(`${error.name} ${error.code} ${error.message}`),
    );
  await record(() => verificationModule.getVerification(db(), actors.reader, unpublished.id));
  await record(() => verificationModule.verifyPage(db(), actors.reader, { pageId: hidden.id, validUntil: addDays(utcToday(), 9) }));
  await record(() => verificationModule.markPageOutdated(db(), actors["no access"], { pageId: visible.id, reason: null }));
  await record(() => verificationModule.clearVerification(db(), actors.editor, { pageId: randomUUID() }));
  expect([...errors]).toEqual(["AppError not_found Not found or no access."]);
});
