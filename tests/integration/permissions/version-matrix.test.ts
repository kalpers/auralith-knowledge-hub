import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";

import { getDatabase } from "@/db";
import { pageVersions, users, userSessions } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import type { FileStorageService } from "@/infrastructure/files/file-storage";
import { downloadFile } from "@/modules/files/downloads";
import type { ShownFile } from "@/modules/files/file-views";
import { trashPage } from "@/modules/pages/trash";
import type { Actor } from "@/modules/permissions/authorize";
import * as removalModule from "@/modules/versions/removal";
import * as restoreModule from "@/modules/versions/restore";
import * as versionModule from "@/modules/versions/versions";

import { actorFor, createUser } from "../../helpers/accounts";
import { testDisk, upload } from "../../helpers/files";
import { edit, key, makePage, pageRow, publish, restrict, write } from "../../helpers/pages";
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
  "space admin excluded from editing",
] as const;
type Who = (typeof who)[number];
type Result = "allowed" | "unauthenticated" | "forbidden" | "not_found";
type Page = Awaited<ReturnType<typeof pageRow>>;

const signedOut: Who[] = ["anonymous", "deactivated editor", "ended session of editor"];
const outside: Who[] = ["organization admin", "no access"];
const excluded: Who[] = ["editor excluded from viewing", "space admin excluded from viewing"];
const editors: Who[] = ["editor", "editor who may delete", "space admin"];
const removers: Who[] = ["space admin", "space admin excluded from editing"];

const actors = {} as Record<Who, Actor | null>;
let storage: FileStorageService;
let spaceId: string;
// Versions 1 to 4. 2 is removed. 3 shows the first file.
let page: Page;
let draftOnly: Page;
let trashed: Page;
let shown: ShownFile;
let removedFile: ShownFile;

const view = (person: Who): Result =>
  outside.includes(person) || excluded.includes(person) ? "not_found" : "allowed";
const change = (allowed: Who[]) => (person: Who): Result =>
  allowed.includes(person) ? "allowed" : view(person) === "allowed" ? "forbidden" : "not_found";
const canEdit = change(editors);
const canRemove = change(removers);
const never = (): Result => "not_found";
/** Once authorized, nothing is there. */
const gone = (rule: (person: Who) => Result) => (person: Who): Result =>
  rule(person) === "allowed" ? "not_found" : rule(person);

const address = (other: Page = page) => ({ spaceId, slug: other.slug });
const download = async (actor: Actor | null, file: ShownFile) => {
  const response = await downloadFile(db(), storage, actor, {
    fileId: file.fileId,
    number: String(file.number),
    download: false,
    method: "GET",
    headers: new Headers(),
  });
  await response.arrayBuffer();
};
const removal = (numbers: number[], pageId = page.id) => ({
  pageId,
  numbers,
  reason: "other" as const,
  note: null,
  deleteDiscarded: false,
  fileVersionIds: [],
});
const restore = (number: number, pageId = page.id) => ({
  pageId,
  number,
  note: null,
  confirmedUserIds: [],
  key: key(),
});

// "allowed" means authorization passed. Arguments then make the command stop on a conflict, so it
// changes nothing.
const operations: Record<string, { run: (actor: Actor | null) => Promise<unknown>; result: (person: Who) => Result }> = {
  listVersions: { run: (a) => versionModule.listVersions(db(), a, address()), result: view },
  "listVersions (missing)": {
    run: (a) => versionModule.listVersions(db(), a, { spaceId, slug: "missing" }),
    result: never,
  },
  "listVersions (trashed)": { run: (a) => versionModule.listVersions(db(), a, address(trashed)), result: never },
  "listVersions (never published)": {
    run: (a) => versionModule.listVersions(db(), a, address(draftOnly)),
    result: (p) => (outside.includes(p) || p === "reader" || p === "commenter" ? "not_found" : "allowed"),
  },
  getVersion: { run: (a) => versionModule.getVersion(db(), a, { ...address(), number: 1 }), result: view },
  "getVersion (current)": { run: (a) => versionModule.getVersion(db(), a, { ...address(), number: 4 }), result: view },
  "getVersion (removed)": { run: (a) => versionModule.getVersion(db(), a, { ...address(), number: 2 }), result: never },
  "getVersion (no such number)": { run: (a) => versionModule.getVersion(db(), a, { ...address(), number: 99 }), result: never },
  "getVersion (trashed)": { run: (a) => versionModule.getVersion(db(), a, { ...address(trashed), number: 1 }), result: never },
  compareVersions: {
    run: (a) => versionModule.compareVersions(db(), a, { ...address(), numbers: [1, 3] }),
    result: view,
  },
  "compareVersions (removed)": {
    run: (a) => versionModule.compareVersions(db(), a, { ...address(), numbers: [1, 2] }),
    result: never,
  },
  "compareVersions (trashed)": {
    run: (a) => versionModule.compareVersions(db(), a, { ...address(trashed), numbers: [1, 2] }),
    result: never,
  },
  previewRestore: {
    run: (a) => restoreModule.previewRestore(db(), a, { pageId: page.id, number: 1 }),
    result: canEdit,
  },
  "previewRestore (removed)": {
    run: (a) => restoreModule.previewRestore(db(), a, { pageId: page.id, number: 2 }),
    result: gone(canEdit),
  },
  "previewRestore (missing page)": {
    run: (a) => restoreModule.previewRestore(db(), a, { pageId: randomUUID(), number: 1 }),
    result: never,
  },
  // The draft has edits nobody confirmed.
  restoreVersion: { run: (a) => restoreModule.restoreVersion(db(), a, restore(1)), result: canEdit },
  "restoreVersion (removed)": { run: (a) => restoreModule.restoreVersion(db(), a, restore(2)), result: gone(canEdit) },
  "restoreVersion (trashed)": { run: (a) => restoreModule.restoreVersion(db(), a, restore(1, trashed.id)), result: never },
  previewRemoval: {
    run: (a) => removalModule.previewRemoval(db(), a, { pageId: page.id, numbers: [1], deleteDiscarded: true }),
    result: canRemove,
  },
  "previewRemoval (removed)": {
    run: (a) => removalModule.previewRemoval(db(), a, { pageId: page.id, numbers: [2], deleteDiscarded: true }),
    result: gone(canRemove),
  },
  "previewRemoval (missing page)": {
    run: (a) => removalModule.previewRemoval(db(), a, { pageId: randomUUID(), numbers: [1], deleteDiscarded: true }),
    result: never,
  },
  removeVersions: { run: (a) => removalModule.removeVersions(db(), a, removal([4])), result: canRemove },
  "removeVersions (removed)": { run: (a) => removalModule.removeVersions(db(), a, removal([2])), result: gone(canRemove) },
  "removeVersions (trashed)": { run: (a) => removalModule.removeVersions(db(), a, removal([1], trashed.id)), result: never },
  "download (in an old version)": { run: (a) => download(a, shown), result: view },
  "download (removed with a version)": { run: (a) => download(a, removedFile), result: never },
};

// Given an authorized transaction.
const notProtected = ["loadVersion"];

const media = (file: ShownFile) => ({
  type: "doc" as const,
  content: [{ type: "media" as const, attrs: { fileId: file.fileId, number: file.number, shown: "file" as const } }],
});

beforeAll(async () => {
  storage = testDisk();
  const people = {} as Record<Who, Awaited<ReturnType<typeof createUser>>>;
  for (const name of who) people[name] = await createUser({ admin: name === "organization admin" });
  const sbu = await createSbuRow([], who.filter((name) => name.startsWith("space admin")).map((name) => people[name]));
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
  const made = await makePage(author, spaceId);
  const add = () => upload(storage, author, made.id, "x", { name: randomUUID(), place: "editor" });
  removedFile = await add();
  await write(author, made.id, media(removedFile));
  await publish(author, made.id);
  shown = await add();
  await write(author, made.id, media(shown));
  await publish(author, made.id);
  await edit(author, made.id, "four");
  await publish(author, made.id);
  await edit(author, made.id, "unpublished");
  page = await pageRow(made.id);
  const admin = actors["space admin"]!;
  const { files } = await removalModule.previewRemoval(db(), admin, { pageId: page.id, numbers: [2], deleteDiscarded: false });
  await removalModule.removeVersions(db(), admin, { ...removal([2]), fileVersionIds: files.map(({ id }) => id) });
  draftOnly = await makePage(author, spaceId, { published: false });
  trashed = await makePage(author, spaceId);
  await edit(author, trashed.id, "two");
  await publish(author, trashed.id);
  trashed = await pageRow(trashed.id);
  await trashPage(db(), author, { pageId: trashed.id, expectedVersion: trashed.version });

  const everyoneBut = (...names: Who[]) =>
    who.filter((name) => !names.includes(name)).map((name) => ({ userId: people[name].id }));
  await restrict(page, "view", everyoneBut(...excluded));
  await restrict(page, "edit", everyoneBut("editor excluded from editing", "space admin excluded from editing"));
  await db().update(users).set({ status: "deactivated" }).where(eq(users.id, people["deactivated editor"].id));
  await db().update(userSessions).set({ endedAt: new Date() }).where(eq(userSessions.id, actors["ended session of editor"]!.sessionId));
});

it("covers every exported operation", () => {
  const exported = [versionModule, restoreModule, removalModule].flatMap((module) =>
    Object.entries(module)
      .filter(([, value]) => typeof value === "function")
      .map(([name]) => name),
  );
  const covered = new Set(Object.keys(operations).map((name) => name.split(" ")[0]).filter((name) => name !== "download"));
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
      if (error.code !== "conflict") outcome = error.code as Result;
    }
    expect(outcome).toBe(signedOut.includes(person) ? "unauthenticated" : result(person));
  });
});

it("changed nothing while checking", async () => {
  const rows = await db().select().from(pageVersions).where(eq(pageVersions.pageId, page.id));
  expect(rows.map(({ number }) => number).sort()).toEqual([1, 3, 4]);
});

it.each(who.filter((name) => view(name) === "allowed" && !signedOut.includes(name)))(
  "%s sees in history what they may, and never the draft",
  async (person) => {
    const list = await versionModule.listVersions(db(), actors[person], address());
    expect(list.versions.map(({ number, removed }) => [number, removed])).toEqual([[4, false], [3, false], [2, true], [1, false]]);
    expect(list.mayRemove).toBe(removers.includes(person));
    expect(list.page.mayRestore).toBe(editors.includes(person));
    const removed = list.versions[2];
    expect(Boolean(removed.removed && removed.why)).toBe(removers.includes(person));
    expect(JSON.stringify(list)).not.toContain("unpublished");
  },
);

it("hidden, missing and trashed pages, and missing and removed versions, give exactly the same error", async () => {
  const errors = new Set<string>();
  const record = (work: Promise<unknown>) =>
    work.then(
      () => errors.add("none"),
      (error: AppError) => errors.add(`${error.name} ${error.code} ${error.message}`),
    );
  const hidden = actors["editor excluded from viewing"];
  for (const [actor, target, number] of [
    [hidden, address(), 1],
    [hidden, { spaceId, slug: "missing" }, 1],
    [actors.reader, address(trashed), 1],
    [actors.reader, address(), 2],
    [actors.reader, address(), 99],
  ] as const) {
    await record(versionModule.getVersion(db(), actor, { ...target, number }));
  }
  expect([...errors]).toEqual(["AppError not_found Not found or no access."]);
});
