import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";

import { getDatabase } from "@/db";
import { accessRequests, discardedDrafts, users, userSessions } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import * as accessModule from "@/modules/collaboration/live-access";
import * as storeModule from "@/modules/collaboration/store-open-draft";
import * as requestModule from "@/modules/pages/access-requests";
import * as discardModule from "@/modules/pages/discarded-drafts";
import * as pageModule from "@/modules/pages/pages";
import * as peopleModule from "@/modules/pages/page-people";
import * as restrictionModule from "@/modules/pages/restrictions";
import * as sidebarModule from "@/modules/pages/space-sidebar";
import * as trashModule from "@/modules/pages/trash";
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
  "editor who may delete",
  "editor excluded from viewing",
  "editor excluded from editing",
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
const editors: Who[] = ["editor", "editor who may delete", "space admin"];

let spaceId: string;
let page: Page;
let draftOnly: Page;
let trashedId: string;
let restrictionId: string;
let requestId: string;
let discardedId: string;
const actors = {} as Record<Who, Actor | null>;

// On the published page.
const viewers = (person: Who): Result =>
  outside.includes(person) || excluded.includes(person) ? "not_found" : "allowed";
const canEdit = (person: Who): Result =>
  editors.includes(person) ? "allowed" : viewers(person) === "allowed" ? "forbidden" : "not_found";
const canDelete = (person: Who): Result =>
  person === "editor" ? "forbidden" : canEdit(person);
// On the space.
const spaceView = (person: Who): Result => (outside.includes(person) ? "not_found" : "allowed");
const spaceEdit = (person: Who): Result =>
  outside.includes(person)
    ? "not_found"
    : person === "reader" || person === "commenter"
      ? "forbidden"
      : "allowed";
const spaceAdmin = (person: Who): Result =>
  outside.includes(person) ? "not_found" : admins.includes(person) ? "allowed" : "forbidden";
// Without saying the thing exists.
const hiddenUnless = (...allowed: Who[]) => (person: Who): Result =>
  allowed.includes(person) ? "allowed" : "not_found";

// "allowed" means authorization passed. Arguments then make the command stop on a conflict or a
// validation failure, so it changes nothing.
const operations: Record<string, { run: (actor: Actor | null) => Promise<unknown>; result: (person: Who) => Result }> = {
  createPage: {
    run: (a) => pageModule.createPage(db(), a, { spaceId, parentId: null, title: page.title }),
    result: spaceEdit,
  },
  "createPage (below a page)": {
    run: (a) => pageModule.createPage(db(), a, { spaceId, parentId: page.id, title: page.title }),
    result: canEdit,
  },
  // A starter template: needs edit in the space, as making the page does (Phase 12 D15).
  "createPage (from a template)": {
    run: (a) => pageModule.createPage(db(), a, { spaceId, parentId: null, title: page.title, template: { kind: "starter", key: "how-to" } }),
    result: spaceEdit,
  },
  // Names only pages the person can view, so everyone signed in is allowed (checked in template-matrix).
  getPageTitles: { run: (a) => pageModule.getPageTitles(db(), a, [page.id]), result: () => "allowed" },
  getTree: { run: (a) => pageModule.getTree(db(), a, spaceId), result: spaceView },
  // Beside every space and page screen (Phase 16, C2).
  getSpaceSidebar: { run: (a) => sidebarModule.getSpaceSidebar(db(), a, spaceId), result: spaceView },
  listPossibleParents: {
    run: (a) => pageModule.listPossibleParents(db(), a, spaceId),
    result: spaceView,
  },
  getPage: { run: (a) => pageModule.getPage(db(), a, { spaceId, slug: page.slug }), result: viewers },
  "getPage (never published)": {
    run: (a) => pageModule.getPage(db(), a, { spaceId, slug: draftOnly.slug }),
    result: hiddenUnless("editor", "editor who may delete", "editor excluded from viewing", "editor excluded from editing", "space admin", "space admin excluded from viewing"),
  },
  "getPage (missing)": {
    run: (a) => pageModule.getPage(db(), a, { spaceId, slug: "missing" }),
    result: () => "not_found",
  },
  getDraft: { run: (a) => pageModule.getDraft(db(), a, { spaceId, slug: page.slug }), result: canEdit },
  getLiveToken: {
    run: (a) => accessModule.getLiveToken(db(), a, { pageId: page.id, schemaVersion: 999 }),
    result: canEdit,
  },
  "getLiveToken (missing)": {
    run: (a) => accessModule.getLiveToken(db(), a, { pageId: randomUUID(), schemaVersion: 1 }),
    result: () => "not_found",
  },
  requireLiveAccess: {
    run: (a) => accessModule.requireLiveAccess(db(), a, { pageId: page.id, generation: 1 }),
    result: canEdit,
  },
  "requireLiveAccess (trashed)": {
    run: (a) => accessModule.requireLiveAccess(db(), a, { pageId: trashedId, generation: 1 }),
    result: () => "not_found",
  },
  // Nothing listens at the address, so those allowed are told it can't be reached.
  storeOpenDraft: { run: (a) => storeModule.storeOpenDraft(db(), a, page.id), result: canEdit },
  findPeopleForPage: {
    run: (a) => peopleModule.findPeopleForPage(db(), a, { pageId: page.id, query: "x" }),
    result: canEdit,
  },
  "findPeopleForPage (missing)": {
    run: (a) => peopleModule.findPeopleForPage(db(), a, { pageId: randomUUID(), query: "x" }),
    result: () => "not_found",
  },
  getPeopleNames: {
    run: (a) => peopleModule.getPeopleNames(db(), a, { pageId: page.id, userIds: [] }),
    result: canEdit,
  },
  previewDiscard: { run: (a) => discardModule.previewDiscard(db(), a, page.id), result: canEdit },
  discardDraft: {
    run: (a) => discardModule.discardDraft(db(), a, { pageId: page.id, confirmedUserIds: [] }),
    result: canEdit,
  },
  listDiscardedDrafts: {
    run: (a) => discardModule.listDiscardedDrafts(db(), a, { spaceId, slug: page.slug }),
    result: canEdit,
  },
  "listDiscardedDrafts (preview)": {
    run: (a) => discardModule.listDiscardedDrafts(db(), a, { spaceId, slug: page.slug, showId: discardedId }),
    result: canEdit,
  },
  "listDiscardedDrafts (another page's)": {
    run: (a) => discardModule.listDiscardedDrafts(db(), a, { spaceId, slug: draftOnly.slug, showId: discardedId }),
    result: () => "not_found",
  },
  recoverDraft: {
    // It isn't valid, so recovering stops after authorization.
    run: (a) => discardModule.recoverDraft(db(), a, { pageId: page.id, discardedId }),
    result: canEdit,
  },
  publishPage: {
    run: (a) => pageModule.publishPage(db(), a, { pageId: page.id, note: null, key: key() }),
    result: canEdit,
  },
  movePage: {
    run: (a) => pageModule.movePage(db(), a, { pageId: page.id, parentId: page.id, beforePageId: null, confirmed: true, key: key() }),
    result: canEdit,
  },
  copyPage: {
    run: (a) => pageModule.copyPage(db(), a, { pageId: page.id, parentId: null, withChildren: false, key: key() }),
    result: (p) => (viewers(p) === "not_found" ? "not_found" : spaceEdit(p)),
  },
  getRestrictions: { run: (a) => restrictionModule.getRestrictions(db(), a, page.id), result: canEdit },
  setRestriction: {
    run: (a) => restrictionModule.setRestriction(db(), a, { pageId: page.id, kind: "view", members: { userIds: [randomUUID()], groupIds: [] }, expectedVersion: 999 }),
    result: canEdit,
  },
  removeRestriction: {
    run: async (a) => {
      const made = await restrict(draftOnly, "edit", []);
      try {
        await restrictionModule.removeRestriction(db(), a, { restrictionId: made.id, emailEnabled: false });
      } finally {
        // Restored by the admin when it was refused, so each person sees the same data.
        await restrictionModule.removeRestriction(db(), actors["space admin"], { restrictionId: made.id, emailEnabled: false }).catch(() => {});
      }
    },
    result: (p) => (admins.includes(p) ? "allowed" : "not_found"),
  },
  "removeRestriction (hidden page)": {
    run: (a) => restrictionModule.removeRestriction(db(), a, { restrictionId: randomUUID(), emailEnabled: false }),
    result: () => "not_found",
  },
  listHiddenRestrictions: {
    run: (a) => restrictionModule.listHiddenRestrictions(db(), a, spaceId),
    result: spaceAdmin,
  },
  trashPage: {
    run: (a) => trashModule.trashPage(db(), a, { pageId: page.id, expectedVersion: 999 }),
    result: canDelete,
  },
  listTrash: { run: (a) => trashModule.listTrash(db(), a, spaceId), result: spaceAdmin },
  restorePage: {
    run: (a) => trashModule.restorePage(db(), a, { spaceId, pageId: trashedId }),
    result: spaceAdmin,
  },
  purgePage: {
    run: async (a) => {
      const extra = await makePage(actors["editor who may delete"]!, spaceId);
      await trashModule.trashPage(db(), actors["editor who may delete"], { pageId: extra.id, expectedVersion: extra.version });
      await trashModule.purgePage(db(), a, { spaceId, pageId: extra.id });
    },
    result: spaceAdmin,
  },
  // The same answer for everyone signed in (10.7).
  requestAccess: {
    run: (a) => requestModule.requestAccess(db(), a, { spaceId, slug: page.slug, note: "", emailEnabled: false }),
    result: () => "allowed",
  },
  // For someone who can view it already, so it changes nothing.
  requestAccessFor: {
    run: (a) => requestModule.requestAccessFor(db(), a, { pageId: page.id, userId: actors.reader!.userId, emailEnabled: false }),
    result: viewers,
  },
  "requestAccessFor (missing page)": {
    run: (a) => requestModule.requestAccessFor(db(), a, { pageId: randomUUID(), userId: actors.reader!.userId, emailEnabled: false }),
    result: () => "not_found",
  },
  listAccessRequests: {
    run: (a) => requestModule.listAccessRequests(db(), a, spaceId),
    result: spaceAdmin,
  },
  listMyPageRequests: {
    run: (a) => requestModule.listMyPageRequests(db(), a, page.id),
    result: viewers,
  },
  dismissAccessRequest: {
    run: async (a) => {
      await requestModule.dismissAccessRequest(db(), a, requestId);
      await db().update(accessRequests).set({ status: "open", closedByUserId: null }).where(eq(accessRequests.id, requestId));
    },
    // The second is the page's owner.
    result: hiddenUnless("space admin", "editor who may delete", "space admin excluded from viewing"),
  },
};

// Helpers given an authorized transaction, and the hourly cleanup.
const notProtected = [
  "findPageId",
  "resolveLinks",
  "resolveReferences",
  "resolvePeople",
  "purgeOldTrash",
  "deleteOldDiscardedDrafts",
  // Parts of copying a space and deleting one, covered in space-move-matrix.test.ts.
  "copyPageRow",
  "publishCopy",
  "purgePageRow",
  // A part of importing, covered in import-export-matrix.test.ts.
  "insertImportedPage",
];

beforeAll(async () => {
  const people = {} as Record<Who, Awaited<ReturnType<typeof createUser>>>;
  for (const name of who) people[name] = await createUser({ admin: name === "organization admin" });
  const sbu = await createSbuRow([], [people["space admin"], people["space admin excluded from viewing"]]);
  spaceId = (await createSpaceRow(sbu.id)).id;
  const give = (name: Who, ...permissions: Parameters<typeof grant>[2][]) =>
    grant(spaceId, { type: "user", id: people[name].id }, ...permissions);
  await give("reader", "space.view");
  await give("commenter", "space.comment");
  for (const name of ["editor", "editor excluded from viewing", "editor excluded from editing", "deactivated editor", "ended session of editor"] as const) {
    await give(name, "space.edit");
  }
  await give("editor who may delete", "space.edit", "space.delete");
  for (const name of who) actors[name] = name === "anonymous" ? null : await actorFor(people[name]);

  const author = actors["editor who may delete"]!;
  page = await makePage(author, spaceId);
  const [discarded] = await db()
    .insert(discardedDrafts)
    .values({
      organizationId: page.organizationId,
      pageId: page.id,
      generation: 99,
      title: "Old",
      state: new Uint8Array([0, 0]),
      stateVersion: 1,
      schemaVersion: 1,
      editorUserIds: [people.editor.id],
      discardedByUserId: people.editor.id,
    })
    .returning();
  discardedId = discarded.id;
  draftOnly = await makePage(author, spaceId, { published: false });
  // Its title is then used by another page, so restoring stops on a conflict.
  const trashed = await makePage(author, spaceId);
  await trashModule.trashPage(db(), author, { pageId: trashed.id, expectedVersion: trashed.version });
  await makePage(author, spaceId, { title: trashed.title });
  trashedId = trashed.id;

  const everyoneBut = (...names: Who[]) =>
    who.filter((name) => !names.includes(name)).map((name) => ({ userId: people[name].id }));
  restrictionId = (await restrict(page, "view", everyoneBut(...excluded))).id;
  await restrict(page, "edit", everyoneBut("editor excluded from editing"));
  const [request] = await db()
    .insert(accessRequests)
    .values({ organizationId: page.organizationId, pageId: draftOnly.id, requesterUserId: people["no access"].id, note: "" })
    .returning();
  requestId = request.id;
  await db().update(users).set({ status: "deactivated" }).where(eq(users.id, people["deactivated editor"].id));
  await db().update(userSessions).set({ endedAt: new Date() }).where(eq(userSessions.id, actors["ended session of editor"]!.sessionId));
});

it("covers every exported operation", () => {
  const exported = [pageModule, restrictionModule, trashModule, requestModule, accessModule, storeModule, discardModule, peopleModule, sidebarModule].flatMap((module) =>
    Object.entries(module)
      .filter(([name, value]) => typeof value === "function" && !name.endsWith("Error"))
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
      if (!["conflict", "validation_failed", "unavailable"].includes(error.code)) outcome = error.code as Result;
      // Someone who may restrict is told that a chosen person doesn't exist only after authorization,
      // and only once the form is current, so this can't hide a refusal.
    }
    expect(outcome).toBe(signedOut.includes(person) ? "unauthenticated" : result(person));
  });
});

it("a space admin excluded by a restriction sees it listed, without a title", async () => {
  const listed = await restrictionModule.listHiddenRestrictions(db(), actors["space admin excluded from viewing"], spaceId);
  const found = listed.find(({ id }) => id === restrictionId);
  expect(found).toMatchObject({ kind: "view", title: null });
});

it("hidden, missing and trashed pages give exactly the same error", async () => {
  const trashed = await makePage(actors.editor!, spaceId, { title: `Gone ${randomUUID()}` });
  await trashModule.trashPage(db(), actors["space admin"], { pageId: trashed.id, expectedVersion: trashed.version });
  const errorOf = (slug: string) =>
    pageModule.getPage(db(), actors["editor excluded from viewing"], { spaceId, slug }).then(
      () => undefined,
      (error: AppError) => ({ name: error.name, code: error.code, message: error.message }),
    );
  const [hidden, missing, gone] = [await errorOf(page.slug), await errorOf("missing"), await errorOf(trashed.slug)];
  expect(hidden).toEqual({ name: "AppError", code: "not_found", message: "Not found or no access." });
  expect(missing).toEqual(hidden);
  expect(gone).toEqual(hidden);
});

it.each(who.filter((name) => !signedOut.includes(name) && !outside.includes(name)))(
  "%s sees in the tree exactly what they may view",
  async (person) => {
    const ids = new Set<string>();
    const visit = (nodes: Awaited<ReturnType<typeof pageModule.getTree>>) =>
      nodes.forEach((node) => {
        ids.add(node.id);
        visit(node.children);
      });
    visit(await pageModule.getTree(db(), actors[person], spaceId));
    expect(ids.has(page.id)).toBe(viewers(person) === "allowed");
    expect(ids.has(draftOnly.id)).toBe(spaceEdit(person) === "allowed");
    expect(ids.has(trashedId)).toBe(false);
  },
);

it.each(who.filter((name) => !signedOut.includes(name) && !outside.includes(name)))(
  "%s sees in the space sidebar exactly what the tree shows them (Phase 16, C2)",
  async (person) => {
    const sidebar = await sidebarModule.getSpaceSidebar(db(), actors[person], spaceId);
    expect(sidebar.tree).toEqual(await pageModule.getTree(db(), actors[person], spaceId));
    const ids = new Set<string>();
    const visit = (nodes: typeof sidebar.tree) =>
      nodes.forEach((node) => {
        ids.add(node.id);
        visit(node.children);
      });
    visit(sidebar.tree);
    expect(ids.has(page.id)).toBe(viewers(person) === "allowed");
  },
);
