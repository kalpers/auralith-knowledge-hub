import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";

import { getDatabase } from "@/db";
import { files, users, userSessions } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import type { FileStorageService } from "@/infrastructure/files/file-storage";
import * as downloadModule from "@/modules/files/downloads";
import * as trashModule from "@/modules/files/file-trash";
import * as fileModule from "@/modules/files/files";
import type { ShownFile } from "@/modules/files/file-views";
import * as uploadModule from "@/modules/files/uploads";
import { trashPage } from "@/modules/pages/trash";
import type { Actor } from "@/modules/permissions/authorize";

import { actorFor, createUser } from "../../helpers/accounts";
import { parts, testDisk, upload } from "../../helpers/files";
import { makePage, pageRow, restrict } from "../../helpers/pages";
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

const signedOut: Who[] = ["anonymous", "deactivated editor", "ended session of editor"];
const outside: Who[] = ["organization admin", "no access"];
const excluded: Who[] = ["editor excluded from viewing", "space admin excluded from viewing"];
const admins: Who[] = ["space admin", "space admin excluded from viewing"];
const editors: Who[] = ["editor", "editor who may delete", "space admin"];

const actors = {} as Record<Who, Actor | null>;
let storage: FileStorageService;
let spaceId: string;
let page: Awaited<ReturnType<typeof pageRow>>;
let other: Awaited<ReturnType<typeof pageRow>>;
// On the page: version 1 and 2 seen by readers, version 3 from the draft.
let shared: ShownFile;
let draftOnly: ShownFile;
let trashed: ShownFile;
let trashedWithClash: ShownFile;
let onTrashedPage: ShownFile;
let onUnpublished: ShownFile;

const view = (person: Who): Result =>
  outside.includes(person) || excluded.includes(person) ? "not_found" : "allowed";
const edit = (person: Who): Result =>
  editors.includes(person) ? "allowed" : view(person) === "allowed" ? "forbidden" : "not_found";
const remove = (person: Who): Result => (person === "editor" ? "forbidden" : edit(person));
const draft = (person: Who): Result => (editors.includes(person) ? "allowed" : "not_found");
const draftDelete = (person: Who): Result =>
  person === "editor" ? "forbidden" : draft(person);
const never = (): Result => "not_found";
const spaceAdmin = (person: Who): Result =>
  outside.includes(person) ? "not_found" : admins.includes(person) ? "allowed" : "forbidden";

const download = (actor: Actor | null, file: ShownFile, number: number, method = "GET") =>
  downloadModule
    .downloadFile(db(), storage, actor, {
      fileId: file.fileId,
      number: String(number),
      download: false,
      method,
      headers: new Headers(),
    })
    .then((response) => response.arrayBuffer());

// "allowed" means authorization passed. Arguments then make the command stop on a conflict, so it
// changes nothing, where that is possible.
const operations: Record<string, { run: (actor: Actor | null) => Promise<unknown>; result: (person: Who) => Result }> = {
  listPageFiles: { run: (a) => fileModule.listPageFiles(db(), a, page.id), result: view },
  "listPageFiles (missing)": { run: (a) => fileModule.listPageFiles(db(), a, randomUUID()), result: never },
  getFileViews: {
    run: (a) => fileModule.getFileViews(db(), a, { pageId: page.id, references: [] }),
    result: edit,
  },
  openFile: { run: (a) => fileModule.openFile(db(), a, { fileId: shared.fileId, number: 2 }), result: view },
  downloadFile: { run: (a) => download(a, shared, 2), result: view },
  "downloadFile (an old version)": { run: (a) => download(a, shared, 1), result: view },
  "downloadFile (headers only)": { run: (a) => download(a, shared, 1, "HEAD"), result: view },
  "downloadFile (a version from the draft)": { run: (a) => download(a, shared, 3), result: draft },
  "downloadFile (a file from the draft)": { run: (a) => download(a, draftOnly, 1), result: draft },
  "downloadFile (no such version)": { run: (a) => download(a, shared, 99), result: never },
  "downloadFile (trashed)": { run: (a) => download(a, trashed, 1), result: never },
  "downloadFile (on a trashed page)": { run: (a) => download(a, onTrashedPage, 1), result: never },
  "downloadFile (on a page never published)": {
    run: (a) => download(a, onUnpublished, 1),
    result: (p) => (outside.includes(p) || p === "reader" || p === "commenter" ? "not_found" : "allowed"),
  },
  "downloadFile (missing)": {
    run: (a) => download(a, { ...shared, fileId: randomUUID() }, 1),
    result: never,
  },
  "downloadFile (a malformed address)": {
    run: (a) => download(a, { ...shared, fileId: "../x" }, 1),
    result: never,
  },
  uploadFile: {
    run: (a) => upload(storage, a, page.id, "x", { name: `${randomUUID()}.txt` }),
    result: edit,
  },
  "uploadFile (from the editor)": {
    run: (a) => upload(storage, a, page.id, "x", { name: `${randomUUID()}.txt`, place: "editor" }),
    result: edit,
  },
  "uploadFile (missing page)": { run: (a) => upload(storage, a, randomUUID(), "x"), result: never },
  renameFile: {
    run: (a) => fileModule.renameFile(db(), a, { fileId: shared.fileId, name: "x", expectedVersion: 999 }),
    result: edit,
  },
  "renameFile (from the draft)": {
    run: (a) => fileModule.renameFile(db(), a, { fileId: draftOnly.fileId, name: "x", expectedVersion: 999 }),
    result: draft,
  },
  "renameFile (trashed)": {
    run: (a) => fileModule.renameFile(db(), a, { fileId: trashed.fileId, name: "x", expectedVersion: 999 }),
    result: never,
  },
  trashFile: {
    run: (a) => fileModule.trashFile(db(), a, { fileId: shared.fileId, expectedVersion: 999 }),
    result: remove,
  },
  "trashFile (from the draft)": {
    run: (a) => fileModule.trashFile(db(), a, { fileId: draftOnly.fileId, expectedVersion: 999 }),
    result: draftDelete,
  },
  copyFileToPage: {
    run: (a) => fileModule.copyFileToPage(db(), a, { pageId: other.id, fileId: shared.fileId, number: 1 }),
    // Needs edit on the other page, which nobody is excluded from, and to see the file.
    result: (p) =>
      outside.includes(p)
        ? "not_found"
        : p === "reader" || p === "commenter"
          ? "forbidden"
          : view(p),
  },
  "copyFileToPage (from the draft)": {
    run: (a) => fileModule.copyFileToPage(db(), a, { pageId: other.id, fileId: draftOnly.fileId, number: 1 }),
    result: (p) => (p === "reader" || p === "commenter" ? "forbidden" : draft(p)),
  },
  listFileTrash: { run: (a) => trashModule.listFileTrash(db(), a, spaceId), result: spaceAdmin },
  restoreFile: {
    run: (a) => trashModule.restoreFile(db(), a, { spaceId, fileId: trashedWithClash.fileId }),
    result: spaceAdmin,
  },
  "restoreFile (on a trashed page)": {
    run: (a) => trashModule.restoreFile(db(), a, { spaceId, fileId: onTrashedPage.fileId }),
    result: (p) => (spaceAdmin(p) === "allowed" ? "not_found" : spaceAdmin(p)),
  },
  purgeFile: {
    run: async (a) => {
      const extra = await upload(storage, actors.editor, page.id, "x", { name: randomUUID() });
      await db().update(files).set({ trashedAt: new Date(), trashedByUserId: actors.editor!.userId }).where(eq(files.id, extra.fileId));
      await trashModule.purgeFile(db(), a, { spaceId, fileId: extra.fileId });
    },
    result: spaceAdmin,
  },
};

// For the hourly cleanup.
const notProtected = ["purgeOldFiles", "removeLeftoverUploads"];

beforeAll(async () => {
  storage = testDisk();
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
  other = await makePage(author, spaceId);
  const add = (pageId: string, name: string, place: "list" | "editor" = "list") =>
    upload(storage, author, pageId, name, { name, place });
  shared = await add(page.id, "shared");
  await add(page.id, "shared");
  await add(page.id, "shared", "editor");
  draftOnly = await add(page.id, "draft", "editor");
  trashed = await add(page.id, "trashed");
  trashedWithClash = await add(page.id, "clash");
  for (const { fileId } of [trashed, trashedWithClash]) {
    await fileModule.trashFile(db(), author, { fileId, expectedVersion: 1 });
  }
  await add(page.id, "clash");
  const unpublished = await makePage(author, spaceId, { published: false });
  onUnpublished = await add(unpublished.id, "file");
  const gone = await makePage(author, spaceId);
  onTrashedPage = await add(gone.id, "file");
  await trashPage(db(), author, { pageId: gone.id, expectedVersion: gone.version });

  const everyoneBut = (...names: Who[]) =>
    who.filter((name) => !names.includes(name)).map((name) => ({ userId: people[name].id }));
  await restrict(page, "view", everyoneBut(...excluded));
  await restrict(page, "edit", everyoneBut("editor excluded from editing"));
  await db().update(users).set({ status: "deactivated" }).where(eq(users.id, people["deactivated editor"].id));
  await db().update(userSessions).set({ endedAt: new Date() }).where(eq(userSessions.id, actors["ended session of editor"]!.sessionId));
});

it("covers every exported operation", () => {
  const exported = [fileModule, trashModule, uploadModule, downloadModule].flatMap((module) =>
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
      if (error.code !== "conflict") outcome = error.code as Result;
    }
    expect(outcome).toBe(signedOut.includes(person) ? "unauthenticated" : result(person));
  });
});

it.each(who.filter((name) => view(name) === "allowed" && !signedOut.includes(name)))(
  "%s is listed exactly the versions they may open",
  async (person) => {
    const { files: listed } = await fileModule.listPageFiles(db(), actors[person], page.id);
    const numbers = listed.find(({ id }) => id === shared.fileId)?.versions.map(({ view: file }) => file.number);
    expect(numbers).toEqual(editors.includes(person) ? [3, 2, 1] : [2, 1]);
    expect(listed.some(({ id }) => id === draftOnly.fileId)).toBe(editors.includes(person));
    expect(listed.some(({ id }) => id === trashed.fileId)).toBe(false);
  },
);

it("an upload refused for lack of permission never reads the file", async () => {
  let reads = 0;
  async function* body() {
    reads += 1;
    yield* parts("x");
  }
  for (const person of ["reader", "no access", "anonymous"] as const) {
    await expect(upload(storage, actors[person], page.id, "", { body: body() })).rejects.toThrow(AppError);
  }
  expect(reads).toBe(0);
});
