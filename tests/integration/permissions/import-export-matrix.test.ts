import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { strToU8, unzipSync } from "fflate";
import { beforeAll, describe, expect, it } from "vitest";

import { getDatabase } from "@/db";
import { users, userSessions } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import type { FileStorageService } from "@/infrastructure/files/file-storage";
import * as exportModule from "@/modules/import-export/exports";
import * as importModule from "@/modules/import-export/imports";
import type { PageContent } from "@/modules/pages/content";
import type { Actor } from "@/modules/permissions/authorize";
import * as importWorkflow from "@/workflows/import-pages";

import { actorFor, createUser } from "../../helpers/accounts";
import { testDisk } from "../../helpers/files";
import { key, makePage, publish, restrict, write } from "../../helpers/pages";
import { createSbuRow, createSpaceRow, grant } from "../../helpers/spaces";

const db = () => getDatabase();

const who = [
  "anonymous",
  "deactivated editor",
  "ended session of editor",
  "organization admin",
  "no access",
  "reader",
  "exporter",
  "commenter",
  "editor",
  "editor who may export",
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
const exporters: Who[] = ["exporter", "editor who may export", "editor excluded from editing", "space admin"];
const spaceEditors: Who[] = ["editor", "editor who may export", "editor excluded from viewing", "editor excluded from editing", "space admin", "space admin excluded from viewing"];
const pageEditors: Who[] = ["editor", "editor who may export", "space admin"];

const actors = {} as Record<Who, Actor | null>;
let storage: FileStorageService;
let spaceId: string;
let page: { id: string };
let unpublished: { id: string };
let takenTitle: string;
const hiddenTitle = `Hidden child ${randomUUID()}`;
const HIDDEN_WORDS = `hidden-${randomUUID()}`;

const view = (person: Who): Result => (outside.includes(person) || excluded.includes(person) ? "not_found" : "allowed");
const exportPage = (person: Who): Result => (view(person) !== "allowed" ? view(person) : exporters.includes(person) ? "allowed" : "forbidden");
const topLevel = (person: Who): Result =>
  outside.includes(person) ? "not_found" : spaceEditors.includes(person) ? "allowed" : "forbidden";
const underPage = (person: Who): Result =>
  view(person) !== "allowed" ? view(person) : pageEditors.includes(person) ? "allowed" : "forbidden";
const never = (): Result => "not_found";
// Never published, so only people who may edit it see it. The one excluded from editing it doesn't.
const unpublishedViewers: Who[] = ["editor", "editor who may export", "editor excluded from viewing", "space admin", "space admin excluded from viewing"];
const unpublishedResult = (person: Who): Result =>
  !unpublishedViewers.includes(person)
    ? "not_found"
    : ["editor who may export", "space admin", "space admin excluded from viewing"].includes(person)
      ? "allowed"
      : "forbidden";

async function drain(work: Promise<exportModule.ExportResult>): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  for await (const part of (await work).body) parts.push(part);
  return new Uint8Array(Buffer.concat(parts));
}

const uploads = () => [{ name: "a.md", bytes: strToU8(`# ${takenTitle}`) }];

// "allowed" means authorization passed. An import then stops on a title clash, so it changes
// nothing. An unpublished page then has nothing to export.
const operations: Record<string, { run: (actor: Actor | null) => Promise<unknown>; result: (person: Who) => Result }> = {
  exportPages: {
    run: (a) => drain(exportModule.exportPages(db(), storage, a, { pageId: page.id, tree: false, format: "markdown", paper: "A4" })),
    result: exportPage,
  },
  "exportPages (a tree, as PDF)": {
    run: (a) => drain(exportModule.exportPages(db(), storage, a, { pageId: page.id, tree: true, format: "pdf", paper: "A4" })),
    result: exportPage,
  },
  "exportPages (never published)": {
    run: (a) =>
      drain(exportModule.exportPages(db(), storage, a, { pageId: unpublished.id, tree: false, format: "markdown", paper: "A4" })).catch((error: unknown) => {
        if (error instanceof exportModule.NothingToExportError) return;
        throw error;
      }),
    result: unpublishedResult,
  },
  "exportPages (missing)": {
    run: (a) => drain(exportModule.exportPages(db(), storage, a, { pageId: randomUUID(), tree: false, format: "markdown", paper: "A4" })),
    result: never,
  },
  getImportPlace: { run: (a) => importModule.getImportPlace(db(), a, { spaceId, parentId: null }), result: topLevel },
  "getImportPlace (under a page)": {
    run: (a) => importModule.getImportPlace(db(), a, { spaceId, parentId: page.id }),
    result: underPage,
  },
  "getImportPlace (under a missing page)": {
    run: (a) => importModule.getImportPlace(db(), a, { spaceId, parentId: randomUUID() }),
    result: never,
  },
  previewImport: {
    run: (a) => importModule.previewImport(db(), a, { spaceId, parentId: null, uploads: uploads() }),
    result: topLevel,
  },
  "previewImport (under a page)": {
    run: (a) => importModule.previewImport(db(), a, { spaceId, parentId: page.id, uploads: uploads() }),
    result: underPage,
  },
  importPages: {
    run: (a) =>
      importWorkflow.importPages(db(), { storage, scanner: undefined }, a, {
        spaceId,
        parentId: null,
        uploads: uploads(),
        titles: {},
        publish: true,
        key: key(),
      }),
    result: topLevel,
  },
  "importPages (under a page)": {
    run: (a) =>
      importWorkflow.importPages(db(), { storage, scanner: undefined }, a, {
        spaceId,
        parentId: page.id,
        uploads: uploads(),
        titles: {},
        publish: false,
        key: key(),
      }),
    result: underPage,
  },
};

// Given an authorized transaction or a person already authorized, or without the database.
const notProtected = ["authorizeImport", "findClashes", "planExport", "readUploads", "zipLayout"];

beforeAll(async () => {
  storage = testDisk();
  const people = {} as Record<Who, Awaited<ReturnType<typeof createUser>>>;
  for (const name of who) people[name] = await createUser({ admin: name === "organization admin" });
  const sbu = await createSbuRow([], [people["space admin"], people["space admin excluded from viewing"]]);
  spaceId = (await createSpaceRow(sbu.id)).id;
  const give = (name: Who, ...permissions: Parameters<typeof grant>[2][]) =>
    grant(spaceId, { type: "user", id: people[name].id }, ...permissions);
  await give("reader", "space.view");
  await give("exporter", "space.view", "space.export");
  await give("commenter", "space.comment");
  for (const name of ["editor", "editor excluded from viewing", "deactivated editor", "ended session of editor"] as const) {
    await give(name, "space.edit");
  }
  await give("editor who may export", "space.edit", "space.export");
  await give("editor excluded from editing", "space.edit", "space.export");
  await give("space admin", "space.administer");
  await give("space admin excluded from viewing", "space.administer");
  for (const name of who) actors[name] = name === "anonymous" ? null : await actorFor(people[name]);

  const author = actors["editor who may export"]!;
  takenTitle = `Taken ${randomUUID()}`;
  page = await makePage(author, spaceId, { title: takenTitle });
  const hidden = await makePage(author, spaceId, { title: hiddenTitle, parentId: page.id, published: false });
  await write(author, hidden.id, { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: HIDDEN_WORDS }] }] } as PageContent);
  await publish(author, hidden.id);
  unpublished = await makePage(author, spaceId, { published: false });

  const everyoneBut = (...names: Who[]) =>
    who.filter((name) => !names.includes(name)).map((name) => ({ userId: people[name].id }));
  const pageRow = { id: page.id, organizationId: people.editor.organizationId, ownerUserId: people["editor who may export"].id };
  await restrict(pageRow, "view", everyoneBut(...excluded));
  await restrict(pageRow, "edit", everyoneBut("editor excluded from editing"));
  // Below the page, a child only the author may view.
  await restrict({ ...pageRow, id: hidden.id }, "view", [{ userId: people["editor who may export"].id }]);
  await restrict({ ...pageRow, id: unpublished.id }, "edit", everyoneBut("editor excluded from editing"));
  await db().update(users).set({ status: "deactivated" }).where(eq(users.id, people["deactivated editor"].id));
  await db().update(userSessions).set({ endedAt: new Date() }).where(eq(userSessions.id, actors["ended session of editor"]!.sessionId));
});

it("covers every exported operation", () => {
  const exported = [exportModule, importModule, importWorkflow].flatMap((module) =>
    Object.entries(module)
      // Classes of errors and settings aren't operations.
      .filter(([name, value]) => typeof value === "function" && /^[a-z]/.test(name))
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

it.each(exporters)("%s gets only the pages they may view in a tree", async (person) => {
  const bytes = await drain(exportModule.exportPages(db(), storage, actors[person], { pageId: page.id, tree: true, format: "markdown", paper: "A4" }));
  const text = bytes[0] === 0x50 && bytes[1] === 0x4b
    ? Object.values(unzipSync(bytes)).map((data) => Buffer.from(data).toString("utf8")).join("\n")
    : Buffer.from(bytes).toString("utf8");
  const mayView = person === "editor who may export";
  expect(text.includes(hiddenTitle)).toBe(mayView);
  expect(text.includes(HIDDEN_WORDS)).toBe(mayView);
});
