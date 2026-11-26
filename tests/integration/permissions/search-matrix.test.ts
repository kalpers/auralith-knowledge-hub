import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";

import { getDatabase } from "@/db";
import { favorites, pageLabels, recentItems, spaces, users, userSessions } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import { addPageComment, startInlineThread } from "@/modules/comments/comments";
import { trashPage } from "@/modules/pages/trash";
import type { Actor } from "@/modules/permissions/authorize";
import * as labelModule from "@/modules/search/labels";
import * as languageModule from "@/modules/search/language";
import * as listModule from "@/modules/search/personal-lists";
import * as searchModule from "@/modules/search/search";

import { actorFor, createUser } from "../../helpers/accounts";
import { testDisk, upload } from "../../helpers/files";
import { edit, key, makePage, pageRow, publish, restrict } from "../../helpers/pages";
import { createSbuRow, createSpaceRow, grant } from "../../helpers/spaces";

const db = () => getDatabase();

const who = [
  "anonymous",
  "deactivated editor",
  "ended session of editor",
  "organization admin",
  "no access",
  "reader",
  "editor",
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
const editors: Who[] = ["editor", "space admin"];

const actors = {} as Record<Who, Actor | null>;
const people = {} as Record<Who, Awaited<ReturnType<typeof createUser>>>;
let spaceId: string;
let archivedSpaceId: string;
let page: Page;
let trashed: Page;
let archived: Page;
let draftOnly: Page;
// Only on the restricted page, in its text, comments, files and labels.
const secret = "zqxhiddenword";
const label = `label-${randomUUID().slice(0, 8)}`;
const open = "zqxopenword";

const view = (person: Who): Result =>
  outside.includes(person) || excluded.includes(person) ? "not_found" : "allowed";
const change = (allowed: Who[]) => (person: Who): Result =>
  allowed.includes(person) ? "allowed" : view(person) === "allowed" ? "forbidden" : "not_found";
const signedIn = (): Result => "allowed";
const never = (): Result => "not_found";
const admins = (person: Who): Result => (person === "organization admin" ? "allowed" : "forbidden");
const viewSpace = (person: Who): Result => (outside.includes(person) ? "not_found" : "allowed");
/** In an archived space, viewing stays and nothing changes. */
const archivedChange = (person: Who): Result => (outside.includes(person) ? "not_found" : "forbidden");

// "allowed" means authorization passed. Arguments then make the command stop with a conflict or an
// invalid request, or change nothing.
const operations: Record<string, { run: (actor: Actor | null) => Promise<unknown>; result: (person: Who) => Result }> = {
  getPageLabels: { run: (a) => labelModule.getPageLabels(db(), a, page.id), result: view },
  "getPageLabels (missing)": { run: (a) => labelModule.getPageLabels(db(), a, randomUUID()), result: never },
  "getPageLabels (trashed)": { run: (a) => labelModule.getPageLabels(db(), a, trashed.id), result: never },
  addLabels: { run: (a) => labelModule.addLabels(db(), a, { pageId: page.id, names: [] }), result: change(editors) },
  "addLabels (archived)": { run: (a) => labelModule.addLabels(db(), a, { pageId: archived.id, names: [] }), result: archivedChange },
  "addLabels (never published)": {
    run: (a) => labelModule.addLabels(db(), a, { pageId: draftOnly.id, names: [] }),
    // Only people who can edit see it. It has no restrictions.
    result: (p) => (editors.includes(p) || excluded.includes(p) ? "allowed" : "not_found"),
  },
  removeLabel: { run: (a) => labelModule.removeLabel(db(), a, { pageId: page.id, name: "not-there" }), result: change(editors) },
  suggestLabels: { run: (a) => labelModule.suggestLabels(db(), a, ""), result: signedIn },
  listLabelPages: { run: (a) => labelModule.listLabelPages(db(), a, { name: label }), result: signedIn },
  isFavorite: { run: (a) => listModule.isFavorite(db(), a, { pageId: page.id }), result: view },
  "isFavorite (space)": { run: (a) => listModule.isFavorite(db(), a, { spaceId }), result: viewSpace },
  "isFavorite (missing)": { run: (a) => listModule.isFavorite(db(), a, { spaceId: randomUUID() }), result: never },
  // Everyone who may view it has it already, so nothing changes.
  setFavorite: { run: (a) => listModule.setFavorite(db(), a, { pageId: page.id, on: true }), result: view },
  "setFavorite (trashed)": { run: (a) => listModule.setFavorite(db(), a, { pageId: trashed.id, on: false }), result: never },
  "setFavorite (space)": { run: (a) => listModule.setFavorite(db(), a, { spaceId, on: false }), result: viewSpace },
  listFavorites: { run: (a) => listModule.listFavorites(db(), a), result: signedIn },
  listRecent: { run: (a) => listModule.listRecent(db(), a), result: signedIn },
  search: { run: (a) => searchModule.search(db(), a, { query: secret }), result: signedIn },
  getSearchOptions: { run: (a) => searchModule.getSearchOptions(db(), a), result: signedIn },
  findAuthors: { run: (a) => searchModule.findAuthors(db(), a, "Searcher"), result: signedIn },
  authorName: { run: (a) => searchModule.authorName(db(), a, randomUUID()), result: signedIn },
  quickFind: { run: (a) => searchModule.quickFind(db(), a, secret), result: signedIn },
  "quickFind (recent)": { run: (a) => searchModule.quickFind(db(), a, ""), result: signedIn },
  // The language it has already, so nothing changes.
  setSearchLanguage: { run: (a) => languageModule.setSearchLanguage(db(), a, "english"), result: admins },
};

// Parts of other commands, given their transaction, and classes.
const notProtected = ["copyLabels", "recordOpened", "forgetPage", "forgetPerson", "LabelLimitError", "FavoriteLimitError"];
// Authorizes, but never throws (D19). What it records is checked below.
const silent = ["recordVisit"];

beforeAll(async () => {
  for (const name of who) people[name] = await createUser({ admin: name === "organization admin", name: `Searcher ${name}` });
  const sbu = await createSbuRow([], who.filter((name) => name.startsWith("space admin")).map((name) => people[name]));
  spaceId = (await createSpaceRow(sbu.id)).id;
  archivedSpaceId = (await createSpaceRow(sbu.id)).id;
  for (const space of [spaceId, archivedSpaceId]) {
    await grant(space, { type: "user", id: people.reader.id }, "space.view", "space.comment");
    for (const name of ["editor", "editor excluded from viewing", "deactivated editor", "ended session of editor"] as const) {
      await grant(space, { type: "user", id: people[name].id }, "space.edit", "space.comment");
    }
  }
  for (const name of who) actors[name] = name === "anonymous" ? null : await actorFor(people[name]);
  const author = actors.editor!;

  page = await makePage(author, spaceId, { title: `Hidden ${secret}`, published: false });
  await edit(author, page.id, `Text ${secret}`);
  await publish(author, page.id);
  page = await pageRow(page.id);
  await addPageComment(db(), actors.reader, { pageId: page.id, body: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: `Comment ${secret}` }] }] }, key: key() });
  await startInlineThread(db(), author, {
    pageId: page.id,
    body: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: `Draft ${secret}` }] }] },
    key: key(),
    on: { type: "draft", quote: "Text" },
  });
  await upload(testDisk(), author, page.id, "bytes", { name: `${secret}.txt` });
  await labelModule.addLabels(db(), author, { pageId: page.id, names: [label] });
  for (const name of who) {
    if (view(name) === "allowed" && !signedOut.includes(name)) {
      await listModule.setFavorite(db(), actors[name], { pageId: page.id, on: true });
      await listModule.recordVisit(db(), actors[name], { pageId: page.id });
    }
  }
  // Also open to everyone who can view the space.
  await makePage(author, spaceId, { title: `Open ${open}` });

  draftOnly = await makePage(author, spaceId, { published: false });
  trashed = await makePage(author, spaceId);
  await trashPage(db(), actors["space admin"], { pageId: trashed.id, expectedVersion: trashed.version });
  archived = await makePage(author, archivedSpaceId);
  await db().update(spaces).set({ status: "archived" }).where(eq(spaces.id, archivedSpaceId));

  const everyoneBut = (...names: Who[]) => who.filter((name) => !names.includes(name)).map((name) => ({ userId: people[name].id }));
  await restrict(page, "view", everyoneBut(...excluded));
  await db().update(users).set({ status: "deactivated" }).where(eq(users.id, people["deactivated editor"].id));
  await db().update(userSessions).set({ endedAt: new Date() }).where(eq(userSessions.id, actors["ended session of editor"]!.sessionId));
});

it("covers every exported operation", () => {
  const exported = [labelModule, languageModule, listModule, searchModule].flatMap((module) =>
    Object.entries(module)
      .filter(([, value]) => typeof value === "function")
      .map(([name]) => name),
  );
  const covered = new Set(Object.keys(operations).map((name) => name.split(" ")[0]));
  expect([...covered, ...notProtected, ...silent].sort()).toEqual(exported.sort());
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

const signedInPeople = who.filter((name) => !signedOut.includes(name));

it.each(signedInPeople)("%s finds the hidden page's text, comments, files and labels only if they may view it", async (person) => {
  const actor = actors[person];
  const sees = view(person) === "allowed";
  const found = await searchModule.search(db(), actor, { query: secret });
  const kinds = found.results.map(({ kind }) => kind).sort();
  // A thread on the draft only for people who can edit (6.7).
  expect(kinds).toEqual(sees ? (editors.includes(person) ? ["comment", "comment", "file", "page"] : ["comment", "file", "page"]) : []);
  expect(JSON.stringify(found).includes(secret)).toBe(sees);
  expect((await searchModule.search(db(), actor, { query: label })).results.length > 0).toBe(sees);
  expect((await searchModule.quickFind(db(), actor, secret)).pages.length).toBe(sees ? 1 : 0);
  expect((await labelModule.suggestLabels(db(), actor, label)).includes(label)).toBe(sees);
  expect((await labelModule.listLabelPages(db(), actor, { name: label })).pages.length).toBe(sees ? 1 : 0);
  expect((await listModule.listFavorites(db(), actor)).some(({ id }) => id === page.id)).toBe(sees);
  expect((await listModule.listRecent(db(), actor)).some(({ id }) => id === page.id)).toBe(sees);
  // The space's open page is found by everyone who can view the space.
  expect((await searchModule.search(db(), actor, { query: open })).results.length).toBe(outside.includes(person) ? 0 : 1);
  // An author's name is offered only to people who can see their work.
  expect((await searchModule.findAuthors(db(), actor, "Searcher reader")).length).toBe(sees ? 1 : 0);
});

it("an organization admin finds nothing without content access", async () => {
  const admin = actors["organization admin"];
  expect((await searchModule.search(db(), admin, { query: open })).results).toEqual([]);
  expect((await searchModule.getSearchOptions(db(), admin)).spaces.map(({ id }) => id)).not.toContain(spaceId);
});

it.each(who)("%s: a visit is recorded only where they may view, and never throws", async (person) => {
  const actor = actors[person];
  const before = actor ? await db().select().from(recentItems).where(eq(recentItems.userId, actor.userId)) : [];
  for (const target of [{ pageId: page.id }, { pageId: trashed.id }, { pageId: randomUUID() }, { spaceId }]) {
    await expect(listModule.recordVisit(db(), actor, target)).resolves.toBeUndefined();
  }
  if (!actor) return;
  const after = await db().select().from(recentItems).where(eq(recentItems.userId, actor.userId));
  if (signedOut.includes(person)) {
    expect(after).toEqual(before);
    return;
  }
  const ids = new Set(after.map((row) => row.pageId ?? row.spaceId));
  expect(ids.has(page.id)).toBe(view(person) === "allowed");
  expect(ids.has(spaceId)).toBe(viewSpace(person) === "allowed");
  // Only what they published themselves, before it was trashed.
  expect(ids.has(trashed.id)).toBe(person === "editor");
});

it("changed nothing while checking", async () => {
  expect(await db().select().from(pageLabels).where(eq(pageLabels.pageId, page.id))).toHaveLength(1);
  // Those who may view it starred it in setup, and no one else could.
  const starred = await db().select().from(favorites).where(and(eq(favorites.pageId, page.id)));
  expect(starred.map(({ userId }) => userId).sort()).toEqual(
    who.filter((name) => view(name) === "allowed" && !signedOut.includes(name)).map((name) => people[name].id).sort(),
  );
  expect(await db().select().from(favorites).where(eq(favorites.spaceId, spaceId))).toEqual([]);
});

it("hidden and missing pages give exactly the same error", async () => {
  const errors = new Set<string>();
  const record = (work: () => Promise<unknown>) =>
    work().then(
      () => errors.add("none"),
      (error: AppError) => errors.add(`${error.name} ${error.code} ${error.message}`),
    );
  const hidden = actors["editor excluded from viewing"];
  await record(() => labelModule.getPageLabels(db(), hidden, page.id));
  await record(() => labelModule.getPageLabels(db(), hidden, randomUUID()));
  await record(() => labelModule.addLabels(db(), hidden, { pageId: page.id, names: ["x"] }));
  await record(() => listModule.setFavorite(db(), hidden, { pageId: page.id, on: true }));
  await record(() => listModule.setFavorite(db(), hidden, { pageId: randomUUID(), on: true }));
  await record(() => listModule.isFavorite(db(), actors["no access"], { spaceId }));
  expect([...errors]).toEqual(["AppError not_found Not found or no access."]);
});
