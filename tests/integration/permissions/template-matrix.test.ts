import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";

import { getDatabase } from "@/db";
import { spaces, templates, users, userSessions } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import type { PageContent } from "@/modules/pages/content";
import type { MacroResult } from "@/modules/pages/macros";
import * as pageModule from "@/modules/pages/pages";
import type { Actor } from "@/modules/permissions/authorize";
import * as accessModule from "@/modules/permissions/template-access";
import { addLabels } from "@/modules/search/labels";
import * as templateModule from "@/modules/templates/templates";

import { actorFor, createUser } from "../../helpers/accounts";
import { testDisk, upload } from "../../helpers/files";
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
const inSpace: Who[] = ["reader", "editor", "editor excluded from viewing", "space admin", "sbu admin"];

const actors = {} as Record<Who, Actor | null>;
const people = {} as Record<Who, Awaited<ReturnType<typeof createUser>>>;
let sbuId: string;
let spaceId: string;
let archivedSpaceId: string;
const ids = {} as Record<"organization" | "sbu" | "space" | "archived", { id: string; name: string }>;
let host: Awaited<ReturnType<typeof pageRow>>;
const label = `macro-${randomUUID().slice(0, 8)}`;
const secret = "zqxtemplatesecret";

const only =
  (...allowed: Who[]) =>
  (person: Who): Result =>
    allowed.includes(person) ? "allowed" : "forbidden";
const hiddenUnless =
  (...allowed: Who[]) =>
  (person: Who): Result =>
    allowed.includes(person) ? "allowed" : "not_found";
/** The space is visible to people in it, so a refusal there is forbidden. */
const inSpaceOnly =
  (...allowed: Who[]) =>
  (person: Who): Result =>
    allowed.includes(person) ? "allowed" : inSpace.includes(person) ? "forbidden" : "not_found";
const managers = { space: ["space admin", "sbu admin"] as Who[], sbu: ["sbu admin"] as Who[] };
const viewHost = (person: Who): Result =>
  outside.includes(person) || person === "editor excluded from viewing" ? "not_found" : "allowed";

// "allowed" means authorization passed. Arguments then make the command stop with a conflict or an
// invalid request, or change nothing.
const operations: Record<string, { run: (actor: Actor | null) => Promise<unknown>; result: (person: Who) => Result }> = {
  "listScopeTemplates (organization)": {
    run: (a) => templateModule.listScopeTemplates(db(), a, { scope: "organization" }),
    result: only("organization admin"),
  },
  // SBU names are visible to everyone, so a refusal is forbidden.
  "listScopeTemplates (sbu)": {
    run: (a) => templateModule.listScopeTemplates(db(), a, { scope: "sbu", sbuId }),
    result: only(...managers.sbu),
  },
  "listScopeTemplates (space)": {
    run: (a) => templateModule.listScopeTemplates(db(), a, { scope: "space", spaceId }),
    result: inSpaceOnly(...managers.space),
  },
  "listScopeTemplates (archived space)": {
    run: (a) => templateModule.listScopeTemplates(db(), a, { scope: "space", spaceId: archivedSpaceId }),
    result: inSpaceOnly(),
  },
  "getTemplate (organization)": { run: (a) => templateModule.getTemplate(db(), a, ids.organization.id), result: hiddenUnless("organization admin") },
  "getTemplate (sbu)": { run: (a) => templateModule.getTemplate(db(), a, ids.sbu.id), result: hiddenUnless(...managers.sbu) },
  "getTemplate (space)": { run: (a) => templateModule.getTemplate(db(), a, ids.space.id), result: hiddenUnless(...managers.space) },
  "getTemplate (archived space)": { run: (a) => templateModule.getTemplate(db(), a, ids.archived.id), result: hiddenUnless() },
  "getTemplate (missing)": { run: (a) => templateModule.getTemplate(db(), a, randomUUID()), result: hiddenUnless() },
  // A name the scope has already, so nothing is made.
  "createTemplate (organization)": {
    run: (a) => templateModule.createTemplate(db(), a, { target: { scope: "organization" }, name: ids.organization.name, description: "", source: { from: "blank" } }),
    result: only("organization admin"),
  },
  "createTemplate (sbu)": {
    run: (a) => templateModule.createTemplate(db(), a, { target: { scope: "sbu", sbuId }, name: ids.sbu.name, description: "", source: { from: "starter", key: "policy" } }),
    result: only(...managers.sbu),
  },
  "createTemplate (space)": {
    run: (a) => templateModule.createTemplate(db(), a, { target: { scope: "space", spaceId }, name: ids.space.name, description: "", source: { from: "blank" } }),
    result: inSpaceOnly(...managers.space),
  },
  "createTemplate (archived space)": {
    run: (a) => templateModule.createTemplate(db(), a, { target: { scope: "space", spaceId: archivedSpaceId }, name: "x", description: "", source: { from: "blank" } }),
    result: inSpaceOnly(),
  },
  // From a page: managing the scope, then viewing the page. The organization admin can't view it.
  "createTemplate (from a hidden page)": {
    run: (a) => templateModule.createTemplate(db(), a, { target: { scope: "space", spaceId }, name: ids.space.name, description: "", source: { from: "page", pageId: host.id } }),
    result: inSpaceOnly(...managers.space),
  },
  // An old version, so it stops on a conflict.
  "updateTemplate (space)": {
    run: (a) => templateModule.updateTemplate(db(), a, { templateId: ids.space.id, version: 999, name: ids.space.name, description: "", content: { type: "doc", content: [{ type: "paragraph" }] } }),
    result: hiddenUnless(...managers.space),
  },
  "updateTemplate (organization)": {
    run: (a) => templateModule.updateTemplate(db(), a, { templateId: ids.organization.id, version: 999, name: ids.organization.name, description: "", content: { type: "doc", content: [{ type: "paragraph" }] } }),
    result: hiddenUnless("organization admin"),
  },
  "deleteTemplate (sbu)": { run: (a) => templateModule.deleteTemplate(db(), a, { templateId: ids.sbu.id, version: 999 }), result: hiddenUnless(...managers.sbu) },
  "deleteTemplate (archived space)": { run: (a) => templateModule.deleteTemplate(db(), a, { templateId: ids.archived.id, version: 999 }), result: hiddenUnless() },
  // Already shown, so nothing changes.
  setStarterHidden: { run: (a) => templateModule.setStarterHidden(db(), a, { key: "policy", hidden: false }), result: only("organization admin") },
  listTemplatesForSpace: {
    run: (a) => templateModule.listTemplatesForSpace(db(), a, spaceId),
    result: inSpaceOnly("editor", "editor excluded from viewing", "space admin", "sbu admin"),
  },
  listSaveTargets: { run: (a) => templateModule.listSaveTargets(db(), a, host.id), result: viewHost },
  getPageTitles: { run: (a) => pageModule.getPageTitles(db(), a, [host.id]), result: () => "allowed" },
};

// Parts of commands, given an authorized transaction, and rules without the database.
const notProtected = ["templateContentFor", "parseTemplateChoice", "targetOf"];
const partsOfAccess = ["requireTemplateManager", "requireManagedTemplate", "requireTemplateUse"];

const p = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
const doc = (...content: unknown[]) => ({ type: "doc", content }) as PageContent;

beforeAll(async () => {
  for (const name of who) people[name] = await createUser({ admin: name === "organization admin", name: `Templater ${name}` });
  const sbuAdmins = who.filter((name) => name.includes("sbu admin") && name !== "other sbu admin").map((name) => people[name]);
  const sbu = await createSbuRow([], sbuAdmins);
  sbuId = sbu.id;
  await createSbuRow([], [people["other sbu admin"]]);
  spaceId = (await createSpaceRow(sbu.id)).id;
  archivedSpaceId = (await createSpaceRow(sbu.id)).id;
  for (const space of [spaceId, archivedSpaceId]) {
    await grant(space, { type: "user", id: people.reader.id }, "space.view");
    await grant(space, { type: "user", id: people.editor.id }, "space.edit");
    await grant(space, { type: "user", id: people["editor excluded from viewing"].id }, "space.edit");
    await grant(space, { type: "user", id: people["space admin"].id }, "space.administer");
  }
  for (const name of who) actors[name] = name === "anonymous" ? null : await actorFor(people[name]);

  const make = async (key: keyof typeof ids, target: accessModule.TemplateTarget, actor: Actor) => {
    const name = `Template ${key} ${randomUUID().slice(0, 8)}`;
    const { id } = await templateModule.createTemplate(db(), actor, { target, name, description: "", source: { from: "blank" } });
    ids[key] = { id, name };
  };
  await make("organization", { scope: "organization" }, actors["organization admin"]!);
  await make("sbu", { scope: "sbu", sbuId }, actors["sbu admin"]!);
  await make("space", { scope: "space", spaceId }, actors["space admin"]!);
  await make("archived", { scope: "space", spaceId: archivedSpaceId }, actors["space admin"]!);
  await db().update(spaces).set({ status: "archived" }).where(eq(spaces.id, archivedSpaceId));

  // A page holding every macro. What each shows is checked per reader below.
  const author = actors.editor!;
  host = await makePage(author, spaceId, { title: `Host ${randomUUID()}` });
  const visible = await makePage(author, spaceId, { parentId: host.id, title: `Visible child ${randomUUID()}` });
  const hidden = await makePage(author, spaceId, { parentId: host.id, title: `Hidden child ${secret}` });
  await makePage(author, spaceId, { parentId: hidden.id, title: `Below hidden ${secret}` });
  await makePage(author, spaceId, { parentId: host.id, title: `Never published ${secret}`, published: false });
  await makePage(author, spaceId, { parentId: visible.id, title: `Grandchild ${randomUUID()}` });
  // Below a page the reader can view, so only its own restriction hides it.
  const hiddenGrandchild = await makePage(author, spaceId, { parentId: visible.id, title: `Hidden grandchild ${secret}` });
  await write(author, hidden.id, doc(p(`Inside ${secret}`)));
  await publish(author, hidden.id);
  await addLabels(db(), author, { pageId: hidden.id, names: [label] });
  await addLabels(db(), author, { pageId: visible.id, names: [label] });
  await upload(testDisk(), author, host.id, "a", { name: "listed.txt", place: "list" });
  await upload(testDisk(), author, host.id, "b", { name: `draft-${secret}.txt`, place: "editor" });
  await write(
    author,
    host.id,
    doc(
      { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "Own heading" }] },
      { type: "tableOfContents", attrs: { maxLevel: 3 } },
      { type: "childPages", attrs: { depth: 3 } },
      { type: "includePage", attrs: { pageId: hidden.id } },
      { type: "includePage", attrs: { pageId: visible.id } },
      { type: "labelPages", attrs: { labels: [label], scope: "space", limit: 10 } },
      { type: "recentPages", attrs: { scope: "all", limit: 50 } },
      { type: "fileList" },
    ),
  );
  await publish(author, host.id);
  host = await pageRow(host.id);
  const everyoneBut = (...names: Who[]) => who.filter((name) => !names.includes(name)).map((name) => ({ userId: people[name].id }));
  await restrict(hidden, "view", everyoneBut("editor excluded from viewing", "reader"));
  await restrict(hiddenGrandchild, "view", everyoneBut("editor excluded from viewing", "reader"));
  // The reader can't view the hidden child, nor anyone else excluded. The host page hides from the
  // excluded editor too.
  await restrict(host, "view", everyoneBut("editor excluded from viewing"));

  await db().update(users).set({ status: "deactivated" }).where(eq(users.id, people["deactivated sbu admin"].id));
  await db().update(userSessions).set({ endedAt: new Date() }).where(eq(userSessions.id, actors["ended session of sbu admin"]!.sessionId));
});

it("covers every exported operation", () => {
  const exported = [templateModule, accessModule].flatMap((module) =>
    Object.entries(module)
      .filter(([name, value]) => typeof value === "function" && !name.endsWith("Error"))
      .map(([name]) => name),
  );
  const covered = new Set(Object.keys(operations).map((name) => name.split(" ")[0]).filter((name) => name !== "getPageTitles"));
  expect([...covered, ...notProtected, ...partsOfAccess].sort()).toEqual(exported.sort());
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

it("changed no template while checking", async () => {
  const rows = await db().select().from(templates).where(eq(templates.organizationId, host.organizationId));
  for (const { id } of Object.values(ids)) expect(rows.find((row) => row.id === id)?.version).toBe(1);
});

const viewers = who.filter((name) => viewHost(name) === "allowed" && !signedOut.includes(name));

it.each(viewers)("%s sees in each macro exactly what they may view (11.4)", async (person) => {
  const result = await pageModule.getPage(db(), actors[person], { spaceId, slug: host.slug });
  if ("redirectTo" in result) throw new Error("Redirected");
  const macros = result.macros as MacroResult[];
  const seesHidden = person !== "reader";
  expect(macros.map(({ type }) => type)).toEqual([
    "tableOfContents",
    "childPages",
    "includePage",
    "includePage",
    "labelPages",
    "recentPages",
    "fileList",
  ]);
  const [, children, hiddenInclude, visibleInclude, byLabel, recent, fileList] = macros;
  const titles = (pages: { title: string; children?: unknown[] }[]): string[] =>
    pages.flatMap((page) => [page.title, ...titles((page.children ?? []) as { title: string }[])]);
  if (children.type !== "childPages" || byLabel.type !== "labelPages" || recent.type !== "recentPages" || fileList.type !== "fileList") {
    throw new Error("Wrong order");
  }
  const childTitles = titles(children.pages);
  expect(childTitles.some((title) => title.startsWith("Visible child"))).toBe(true);
  expect(childTitles.some((title) => title.startsWith("Grandchild"))).toBe(true);
  // Never published, so readers and editors alike see it only in the tree.
  expect(childTitles.some((title) => title.startsWith("Never published"))).toBe(false);
  expect(childTitles.some((title) => title.includes(secret))).toBe(seesHidden);
  expect(childTitles.some((title) => title.startsWith("Below hidden"))).toBe(seesHidden);
  expect(childTitles.some((title) => title.startsWith("Hidden grandchild"))).toBe(seesHidden);
  expect(hiddenInclude).toMatchObject(seesHidden ? { state: "shown" } : { state: "missing" });
  expect(visibleInclude).toMatchObject({ state: "shown" });
  expect(byLabel.pages).toHaveLength(seesHidden ? 2 : 1);
  expect(recent.pages.some(({ title }) => title.includes(secret))).toBe(seesHidden);
  // Readers of the published page see listed files only, never one only the draft uses (D10).
  expect(fileList.files.map(({ name }) => name)).toEqual(["listed.txt"]);
  expect(JSON.stringify(macros).includes(secret)).toBe(seesHidden);
});

it("an organization admin without content access sees no page through templates", async () => {
  const admin = actors["organization admin"];
  await expect(templateModule.listSaveTargets(db(), admin, host.id)).rejects.toMatchObject({ code: "not_found" });
  expect(await pageModule.getPageTitles(db(), admin, [host.id])).toEqual([]);
});

it("hidden and missing templates give exactly the same error", async () => {
  const errors = new Set<string>();
  const record = (work: () => Promise<unknown>) =>
    work().then(
      () => errors.add("none"),
      (error: AppError) => errors.add(`${error.name} ${error.code} ${error.message}`),
    );
  await record(() => templateModule.getTemplate(db(), actors.editor, ids.space.id));
  await record(() => templateModule.getTemplate(db(), actors["other sbu admin"], ids.sbu.id));
  await record(() => templateModule.getTemplate(db(), actors.editor, randomUUID()));
  await record(() => templateModule.deleteTemplate(db(), actors.reader, { templateId: ids.space.id, version: 1 }));
  expect([...errors]).toEqual(["AppError not_found Not found or no access."]);
});
