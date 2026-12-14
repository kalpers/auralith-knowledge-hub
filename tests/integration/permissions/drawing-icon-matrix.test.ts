import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";

import { getDatabase } from "@/db";
import { drawingIconPacks, drawingIcons, users, userSessions } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import * as iconModule from "@/modules/drawing-icons/drawing-icons";
import type { Actor } from "@/modules/permissions/authorize";

import { actorFor, createUser } from "../../helpers/accounts";
import { createSbuRow, createSpaceRow, grant } from "../../helpers/spaces";

// Phase 22 D6, D10: managing icon packs needs drawing-icons.manage; finding and using icons needs
// only a live session in the organization.

const db = () => getDatabase();

const who = [
  "anonymous",
  "deactivated admin",
  "ended session of admin",
  "organization admin",
  "member",
  "space editor",
  "space admin",
  "sbu admin",
] as const;
type Who = (typeof who)[number];
type Result = "allowed" | "unauthenticated" | "forbidden" | "not_found";

const signedOut: Who[] = ["anonymous", "deactivated admin", "ended session of admin"];

const actors = {} as Record<Who, Actor | null>;
let packId: string;
let packName: string;
let iconId: string;

const manager = (person: Who): Result => (person === "organization admin" ? "allowed" : "forbidden");
const member = (): Result => "allowed";

// "allowed" means authorization passed. Arguments then make the command stop with a conflict or an
// invalid request, or change nothing.
const operations: Record<string, { run: (actor: Actor | null) => Promise<unknown>; result: (person: Who) => Result }> = {
  // The name is taken, so nothing is uploaded.
  uploadIconPack: {
    run: (a) => iconModule.uploadIconPack(db(), a, { name: packName, sourceNote: "x", uploads: [] }),
    result: manager,
  },
  listIconPacks: { run: (a) => iconModule.listIconPacks(db(), a), result: manager },
  // The same name, so nothing changes but the audit.
  renameIconPack: { run: (a) => iconModule.renameIconPack(db(), a, { packId, name: packName }), result: manager },
  "renameIconPack (missing)": { run: (a) => iconModule.renameIconPack(db(), a, { packId: randomUUID(), name: "x" }), result: (p) => (p === "organization admin" ? "not_found" : "forbidden") },
  // Already active, so nothing changes.
  setIconPackRetired: { run: (a) => iconModule.setIconPackRetired(db(), a, { packId, retired: false }), result: manager },
  // A pack that isn't there.
  deleteIconPack: { run: (a) => iconModule.deleteIconPack(db(), a, randomUUID()), result: (p) => (p === "organization admin" ? "not_found" : "forbidden") },
  listPalettePacks: { run: (a) => iconModule.listPalettePacks(db(), a), result: member },
  findDrawingIcons: { run: (a) => iconModule.findDrawingIcons(db(), a, { query: "matrix", offset: 0 }), result: member },
  getDrawingIcons: { run: (a) => iconModule.getDrawingIcons(db(), a, [iconId]), result: member },
};

// Given an authorized transaction by its callers.
const notProtected = ["resolveDrawingIcons"];

beforeAll(async () => {
  const people = {} as Record<Who, Awaited<ReturnType<typeof createUser>>>;
  for (const name of who) people[name] = await createUser({ admin: name.includes("admin") && name !== "space admin" && name !== "sbu admin", name: `Iconer ${name}` });
  const sbu = await createSbuRow([], [people["sbu admin"]]);
  const spaceId = (await createSpaceRow(sbu.id)).id;
  await grant(spaceId, { type: "user", id: people["space editor"].id }, "space.edit");
  await grant(spaceId, { type: "user", id: people["space admin"].id }, "space.administer");
  for (const name of who) actors[name] = name === "anonymous" ? null : await actorFor(people[name]);

  packName = `Matrix pack ${randomUUID().slice(0, 8)}`;
  const [pack] = await db()
    .insert(drawingIconPacks)
    .values({ organizationId: people.member.organizationId, name: packName, sourceNote: "x", createdByUserId: people["organization admin"].id })
    .returning();
  packId = pack.id;
  const [icon] = await db()
    .insert(drawingIcons)
    .values({ packId, organizationId: pack.organizationId, name: "Matrix icon", tree: { viewBox: [0, 0, 1, 1], nodes: [{ name: "rect", attrs: { width: "1", height: "1" } }] } })
    .returning();
  iconId = icon.id;

  await db().update(users).set({ status: "deactivated" }).where(eq(users.id, people["deactivated admin"].id));
  await db().update(userSessions).set({ endedAt: new Date() }).where(eq(userSessions.id, actors["ended session of admin"]!.sessionId));
});

it("covers every exported operation", () => {
  const exported = Object.entries(iconModule)
    .filter(([name, value]) => typeof value === "function" && !name.endsWith("Error"))
    .map(([name]) => name);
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
      if (error.code !== "conflict" && error.code !== "validation_failed") outcome = error.code as Result;
    }
    expect(outcome).toBe(signedOut.includes(person) ? "unauthenticated" : result(person));
  });
});

it("changed no pack while checking", async () => {
  const [pack] = await db().select().from(drawingIconPacks).where(eq(drawingIconPacks.id, packId));
  expect(pack).toMatchObject({ name: packName, retiredAt: null });
});

it("organization admins manage packs without any content access", async () => {
  // Packs hold no page content, so managing them gives no view of pages (README: admins get no
  // automatic content access). The pack list names packs and their uploaders only.
  const listed = await iconModule.listIconPacks(db(), actors["organization admin"]);
  expect(Object.keys(listed.find((pack) => pack.id === packId) ?? {}).sort()).toEqual(
    ["createdAt", "createdBy", "icons", "id", "name", "retired", "sourceNote"].sort(),
  );
});
