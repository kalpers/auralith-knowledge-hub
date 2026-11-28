import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";

import { getDatabase } from "@/db";
import { spaceRequests, spaces, users, userSessions } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import type { Actor } from "@/modules/permissions/authorize";
import * as adminModule from "@/modules/spaces/space-admin";
import * as requestModule from "@/modules/spaces/space-requests";
import * as rowModule from "@/modules/spaces/space-rows";
import * as statusModule from "@/modules/spaces/space-status";
import * as copyModule from "@/workflows/copy-space";
import * as deleteModule from "@/workflows/delete-space";
import * as movePageModule from "@/workflows/move-page";
import * as moveSpaceModule from "@/workflows/move-space";

import { actorFor, createUser } from "../../helpers/accounts";
import { key, makePage, restrict } from "../../helpers/pages";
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
  "exporter",
  "space admin",
  "space admin excluded from viewing",
  "sbu admin",
] as const;
type Who = (typeof who)[number];
type Result = "allowed" | "unauthenticated" | "forbidden" | "not_found";

const signedOut: Who[] = ["anonymous", "deactivated sbu admin", "ended session of sbu admin"];
const actors = {} as Record<Who, Actor | null>;
const people = {} as Record<Who, Awaited<ReturnType<typeof createUser>>>;
let sbuId: string;
let otherSbuId: string;
let spaceId: string;
let targetSpaceId: string;
let archivedId: string;
let page: Awaited<ReturnType<typeof makePage>>;
let hidden: Awaited<ReturnType<typeof makePage>>;
const secret = "zqxmovesecret";

const always = (): Result => "allowed";
const only =
  (allowed: Who[], otherwise: (person: Who) => Result = () => "forbidden") =>
  (person: Who): Result =>
    allowed.includes(person) ? "allowed" : otherwise(person);
/** People who can view the source space; anyone else is told it isn't there. */
const inSpace: Who[] = ["reader", "editor", "exporter", "space admin", "space admin excluded from viewing", "sbu admin"];
const hiddenOutside = (person: Who): Result => (inSpace.includes(person) ? "forbidden" : "not_found");
/** A request in the space's SBU is unknown to everyone not taking part in it. */
const parties = (forbidden: Who[]) => (person: Who): Result => (forbidden.includes(person) ? "forbidden" : "not_found");

/** A new request for each check, so one person's step doesn't change the next one's. */
async function freshRequest(kind: "move" | "copy", status: "waiting-target" | "waiting-organization", name?: string) {
  const [request] = await db()
    .insert(spaceRequests)
    .values({
      organizationId: people["sbu admin"].organizationId,
      kind,
      // Moves of the source are one at a time, so each fresh move is of a space of its own.
      spaceId: kind === "move" ? (await createSpaceRow(sbuId)).id : spaceId,
      fromSbuId: sbuId,
      toSbuId: otherSbuId,
      name: name ?? `Request ${randomUUID()}`,
      status,
      requestedByUserId: kind === "move" ? people["sbu admin"].id : people.exporter.id,
      ...(status === "waiting-organization" ? { approvedByUserId: people["other sbu admin"].id, approvedAt: new Date() } : {}),
    })
    .returning();
  return request.id;
}

const version = async (id: string) => (await db().select().from(spaces).where(eq(spaces.id, id)))[0].version;

// "allowed" means authorization passed. Arguments then make the command stop with a conflict or an
// invalid request, or change only what the check made for itself.
const operations: Record<string, { run: (actor: Actor | null) => Promise<unknown>; result: (person: Who) => Result }> = {
  // A stale version: authorized, then a conflict.
  archiveSpace: { run: (a) => statusModule.archiveSpace(db(), a, { spaceId, expectedVersion: 999 }), result: only(["sbu admin"], hiddenOutside) },
  // It is active, so a conflict.
  reactivateSpace: { run: (a) => statusModule.reactivateSpace(db(), a, { spaceId, expectedVersion: 1 }), result: only(["sbu admin"], hiddenOutside) },
  // Its own SBU: authorized, then refused.
  requestSpaceMove: { run: (a) => requestModule.requestSpaceMove(db(), a, { spaceId, toSbuId: sbuId, name: "Same" }), result: only(["sbu admin"], hiddenOutside) },
  approveSpaceMove: {
    run: async (a) => requestModule.approveSpaceMove(db(), a, { requestId: await freshRequest("move", "waiting-target") }),
    result: only(["other sbu admin"], parties(["sbu admin", "organization admin"])),
  },
  "declineSpaceRequest (move)": {
    run: async (a) => requestModule.declineSpaceRequest(db(), a, await freshRequest("move", "waiting-target")),
    result: only(["other sbu admin", "organization admin"], parties(["sbu admin"])),
  },
  "declineSpaceRequest (copy)": {
    run: async (a) => requestModule.declineSpaceRequest(db(), a, await freshRequest("copy", "waiting-target")),
    result: only(["other sbu admin"], parties(["sbu admin", "exporter"])),
  },
  "cancelSpaceRequest (move)": {
    run: async (a) => requestModule.cancelSpaceRequest(db(), a, await freshRequest("move", "waiting-target")),
    result: only(["sbu admin"], parties(["other sbu admin", "organization admin"])),
  },
  "cancelSpaceRequest (copy)": {
    run: async (a) => requestModule.cancelSpaceRequest(db(), a, await freshRequest("copy", "waiting-target")),
    result: only(["exporter"], parties(["sbu admin", "other sbu admin"])),
  },
  "cancelSpaceRequest (missing)": { run: (a) => requestModule.cancelSpaceRequest(db(), a, randomUUID()), result: () => "not_found" },
  // A name used in the target SBU, so authorized, then a conflict.
  carryOutSpaceMove: {
    run: async (a) => moveSpaceModule.carryOutSpaceMove(db(), a, { requestId: await freshRequest("move", "waiting-organization", takenName) }),
    result: only(["organization admin"]),
  },
  // Copies a small space for the target SBU's admin.
  acceptSpaceCopy: {
    run: async (a) => copyModule.acceptSpaceCopy(db(), a, { requestId: await freshRequest("copy", "waiting-target"), name: `Copy ${randomUUID()}`, key: key() }),
    result: only(["other sbu admin"], parties(["sbu admin", "exporter"])),
  },
  // Makes a request, for those who may export.
  requestSpaceCopy: {
    run: (a) => copyModule.requestSpaceCopy(db(), a, { spaceId, toSbuId: otherSbuId, name: `Asked ${randomUUID()}`, key: key() }),
    result: only(["exporter", "space admin", "space admin excluded from viewing", "sbu admin"], hiddenOutside),
  },
  listSpaceRequests: { run: (a) => requestModule.listSpaceRequests(db(), a), result: always },
  countWaitingRequests: { run: (a) => requestModule.countWaitingRequests(db(), a), result: always },
  listArchivedSpaces: { run: (a) => adminModule.listArchivedSpaces(db(), a), result: only(["organization admin"]) },
  // The wrong name, so authorized, then refused.
  deleteSpace: { run: async (a) => adminModule.deleteSpace(db(), a, { spaceId: archivedId, confirmName: "wrong", expectedVersion: await version(archivedId) }), result: only(["organization admin"]) },
  "deleteSpace (active)": { run: (a) => adminModule.deleteSpace(db(), a, { spaceId, confirmName: "x", expectedVersion: 1 }), result: (p) => (p === "organization admin" ? "not_found" : "forbidden") },
  // Its title is used in the target, so authorized, then a conflict.
  movePageToSpace: {
    run: (a) => movePageModule.movePageToSpace(db(), a, { pageId: page.id, spaceId: targetSpaceId, parentId: null, titles: {}, key: key() }),
    result: only(["space admin"], (p) => (["reader", "editor", "exporter"].includes(p) ? "forbidden" : "not_found")),
  },
  "movePageToSpace (restricted page)": {
    run: (a) => movePageModule.movePageToSpace(db(), a, { pageId: hidden.id, spaceId: targetSpaceId, parentId: null, titles: {}, key: key() }),
    result: only(["space admin"], (p) => (["reader", "editor", "exporter"].includes(p) ? "forbidden" : "not_found")),
  },
  previewMoveToSpace: {
    run: (a) => movePageModule.previewMoveToSpace(db(), a, { pageId: page.id, spaceId: targetSpaceId }),
    result: only(["space admin"], (p) => (["reader", "editor", "exporter"].includes(p) ? "forbidden" : "not_found")),
  },
};
let takenName: string;

// Run by the worker, or given an authorized transaction.
const notProtected = ["purgeDeletingSpaces", "listDeletingSpaces", "MoveBlockedError", "TitleClashError", "SpaceTooLargeError"];
const partsOfCommands = ["cancelOpenMoves", "auditRequest", "requireSbu", "requireRequest", "advance", "assertNameFree", "grantSbuDefaults", "insertSbuSpace"];

beforeAll(async () => {
  for (const name of who) people[name] = await createUser({ admin: name === "organization admin", name: `Mover ${name}` });
  const admins = who.filter((name) => name.includes("sbu admin") && name !== "other sbu admin").map((name) => people[name]);
  sbuId = (await createSbuRow([], admins)).id;
  otherSbuId = (await createSbuRow([], [people["other sbu admin"]])).id;
  spaceId = (await createSpaceRow(sbuId)).id;
  archivedId = (await createSpaceRow(sbuId, "archived")).id;
  const target = await createSpaceRow(otherSbuId);
  targetSpaceId = target.id;
  takenName = target.name!;
  await grant(spaceId, { type: "user", id: people.reader.id }, "space.view");
  await grant(spaceId, { type: "user", id: people.editor.id }, "space.edit");
  await grant(spaceId, { type: "user", id: people.exporter.id }, "space.export");
  for (const name of ["space admin", "space admin excluded from viewing"] as const) {
    await grant(spaceId, { type: "user", id: people[name].id }, "space.administer");
    await grant(targetSpaceId, { type: "user", id: people[name].id }, "space.edit");
  }
  await grant(targetSpaceId, { type: "user", id: people.editor.id }, "space.edit");
  for (const name of who) actors[name] = name === "anonymous" ? null : await actorFor(people[name]);

  const author = actors["space admin"]!;
  const title = `Shared ${randomUUID()}`;
  await makePage(actors["other sbu admin"]!, targetSpaceId, { title });
  page = await makePage(author, spaceId, { title });
  hidden = await makePage(author, spaceId, { title: `Hidden ${secret}` });
  await makePage(actors["other sbu admin"]!, targetSpaceId, { title: hidden.title });
  await restrict(hidden, "view", [{ userId: people["space admin"].id }, { userId: people.reader.id }, { userId: people.editor.id }, { userId: people.exporter.id }]);
  // Hidden from this space admin as a whole.
  await restrict(page, "view", who.filter((name) => name !== "space admin excluded from viewing").map((name) => ({ userId: people[name].id })));

  await db().update(users).set({ status: "deactivated" }).where(eq(users.id, people["deactivated sbu admin"].id));
  await db().update(userSessions).set({ endedAt: new Date() }).where(eq(userSessions.id, actors["ended session of sbu admin"]!.sessionId));
});

it("covers every exported operation", () => {
  const exported = [statusModule, requestModule, adminModule, rowModule, copyModule, deleteModule, movePageModule, moveSpaceModule].flatMap((module) =>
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

it("changed no space, page or archive while checking", async () => {
  const [source] = await db().select().from(spaces).where(eq(spaces.id, spaceId));
  expect([source.status, source.sbuId]).toEqual(["active", sbuId]);
  const [archived] = await db().select().from(spaces).where(eq(spaces.id, archivedId));
  expect(archived.status).toBe("archived");
  const { pages } = await import("@/db/schema");
  const rows = await db().select({ spaceId: pages.spaceId }).from(pages).where(eq(pages.spaceId, spaceId));
  expect(rows).toHaveLength(2);
});

const signedIn = who.filter((name) => !signedOut.includes(name));

it.each(signedIn)("%s sees only the space requests they take part in, and never page titles", async (person) => {
  const listed = await requestModule.listSpaceRequests(db(), actors[person]);
  const takesPart = ["sbu admin", "other sbu admin", "organization admin", "exporter", "space admin", "space admin excluded from viewing"].includes(person);
  expect(listed.length > 0).toBe(takesPart);
  if (person === "organization admin") expect(listed.every(({ kind }) => kind === "move")).toBe(true);
  expect(JSON.stringify(listed)).not.toContain(secret);
});

it("an organization admin sees archived spaces' names and counts, never their pages", async () => {
  const archived = await adminModule.listArchivedSpaces(db(), actors["organization admin"]);
  expect(archived.map(({ id }) => id)).toContain(archivedId);
  expect(JSON.stringify(archived)).not.toContain(secret);
  expect(Object.keys(archived[0]).sort()).toEqual(["archivedAt", "archivedBy", "files", "id", "name", "pages", "sbuName", "type", "version"]);
});

it("hidden and missing pages give exactly the same error on a move", async () => {
  const errors = new Set<string>();
  const record = (work: () => Promise<unknown>) =>
    work().then(
      () => errors.add("none"),
      (error: AppError) => errors.add(`${error.name} ${error.code} ${error.message}`),
    );
  const editor = actors["space admin excluded from viewing"];
  await record(() => movePageModule.movePageToSpace(db(), editor, { pageId: page.id, spaceId: targetSpaceId, parentId: null, titles: {}, key: key() }));
  await record(() => movePageModule.movePageToSpace(db(), editor, { pageId: randomUUID(), spaceId: targetSpaceId, parentId: null, titles: {}, key: key() }));
  await record(() => movePageModule.previewMoveToSpace(db(), editor, { pageId: page.id, spaceId: targetSpaceId }));
  await record(() => movePageModule.previewMoveToSpace(db(), editor, { pageId: randomUUID(), spaceId: targetSpaceId }));
  expect([...errors]).toEqual(["AppError not_found Not found or no access."]);
});
