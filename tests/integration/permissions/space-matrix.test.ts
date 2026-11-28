import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";

import { getDatabase } from "@/db";
import { users, userSessions } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import * as groupModule from "@/modules/groups/groups";
import type { Actor } from "@/modules/permissions/authorize";
import * as sbuModule from "@/modules/sbus/sbus";
import * as spaceModule from "@/modules/spaces/spaces";

import { actorFor, createUser } from "../../helpers/accounts";
import {
  createGroupRow,
  createPersonalSpaceRow,
  createSbuRow,
  createSpaceRow,
  grant,
} from "../../helpers/spaces";

const db = () => getDatabase();
const missing = randomUUID();

const who = [
  "anonymous",
  "deactivated SBU admin",
  "ended session of SBU admin",
  "organization admin",
  "SBU admin",
  "other SBU's admin",
  "member",
  "other SBU's member",
  "person with a direct grant",
  "person with a group grant",
  "space administrator",
  "person with no access",
] as const;
type Who = (typeof who)[number];
type Result = "allowed" | "unauthenticated" | "forbidden" | "not_found";
type Run = (actor: Actor | null) => Promise<unknown>;

const signedOut: Who[] = ["anonymous", "deactivated SBU admin", "ended session of SBU admin"];
const canView: Who[] = [
  "SBU admin",
  "member",
  "other SBU's member",
  "other SBU's admin",
  "person with a direct grant",
  "person with a group grant",
  "space administrator",
];

let sbuId: string;
let spaceId: string;
let hiddenSpaceId: string;
let personalSpaceId: string;
let organizationGroupId: string;
let sbuGroupId: string;
let target: Awaited<ReturnType<typeof createUser>>;
const actors = {} as Record<Who, Actor | null>;

// "allowed" means authorization passed. Arguments are chosen so the command then stops on a
// conflict, or on a validation failure, and changes nothing.
const operations: Record<string, { run: Run; result: (person: Who) => Result }> = {
  listSbus: { run: (a) => sbuModule.listSbus(db(), a), result: () => "allowed" },
  getSbu: { run: (a) => sbuModule.getSbu(db(), a, sbuId), result: () => "allowed" },
  createSbu: {
    run: (a) => sbuModule.createSbu(db(), a, `SBU ${randomUUID()}`),
    result: (p) => (p === "organization admin" ? "allowed" : "forbidden"),
  },
  renameSbu: {
    run: (a) => sbuModule.renameSbu(db(), a, { sbuId, name: "Name", expectedVersion: 99 }),
    result: managesPeople,
  },
  listSbuMembers: {
    run: (a) => sbuModule.listSbuMembers(db(), a, sbuId),
    result: managesPeople,
  },
  addSbuMember: {
    run: (a) =>
      sbuModule.addSbuMember(db(), a, {
        sbuId,
        email: target.email,
        name: "Name",
        delivery: "shown",
        emailEnabled: false,
      }),
    result: managesPeople,
  },
  renewSbuInvitation: {
    run: (a) =>
      sbuModule.renewSbuInvitation(db(), a, {
        sbuId,
        userId: target.id,
        delivery: "shown",
        emailEnabled: false,
      }),
    result: managesPeople,
  },
  setSbuRole: {
    run: (a) =>
      sbuModule.setSbuRole(db(), a, {
        sbuId,
        userId: target.id,
        role: "member",
        emailEnabled: false,
      }),
    result: managesPeople,
  },
  removeSbuMember: {
    run: async (a) => {
      // Restored, so each person sees the same data.
      await sbuModule.removeSbuMember(db(), a, { sbuId, userId: target.id });
      await sbuModule.addSbuMember(db(), actors["organization admin"], {
        sbuId,
        email: target.email,
        name: "Name",
        delivery: "shown",
        emailEnabled: false,
      });
    },
    result: managesPeople,
  },
  reviewSbuAccess: {
    run: (a) => sbuModule.reviewSbuAccess(db(), a, { sbuId, userId: target.id }),
    result: sbuAdminOnly,
  },
  listOrganizationGroups: {
    run: (a) => groupModule.listOrganizationGroups(db(), a),
    result: (p) => (p === "organization admin" ? "allowed" : "forbidden"),
  },
  listSbuGroups: { run: (a) => groupModule.listSbuGroups(db(), a, sbuId), result: sbuAdminOnly },
  "getGroup (organization)": {
    run: (a) => groupModule.getGroup(db(), a, organizationGroupId),
    result: hiddenUnless("organization admin"),
  },
  "getGroup (SBU)": {
    run: (a) => groupModule.getGroup(db(), a, sbuGroupId),
    result: hiddenUnless("SBU admin"),
  },
  "createGroup (organization)": {
    run: (a) => groupModule.createGroup(db(), a, { sbuId: null, name: `G ${randomUUID()}` }),
    result: (p) => (p === "organization admin" ? "allowed" : "forbidden"),
  },
  "createGroup (SBU)": {
    run: (a) => groupModule.createGroup(db(), a, { sbuId, name: `G ${randomUUID()}` }),
    result: sbuAdminOnly,
  },
  "renameGroup (organization)": {
    run: (a) =>
      groupModule.renameGroup(db(), a, {
        groupId: organizationGroupId,
        name: "Name",
        expectedVersion: 99,
      }),
    result: hiddenUnless("organization admin"),
  },
  "renameGroup (SBU)": {
    run: (a) =>
      groupModule.renameGroup(db(), a, { groupId: sbuGroupId, name: "Name", expectedVersion: 99 }),
    result: hiddenUnless("SBU admin"),
  },
  "deleteGroup (organization)": {
    run: async (a) => groupModule.deleteGroup(db(), a, (await createGroupRow(null)).id),
    result: hiddenUnless("organization admin"),
  },
  "deleteGroup (SBU)": {
    run: async (a) => groupModule.deleteGroup(db(), a, (await createGroupRow(sbuId)).id),
    result: hiddenUnless("SBU admin"),
  },
  "addGroupMember (organization)": {
    run: async (a) =>
      groupModule.addGroupMember(db(), a, {
        groupId: (await createGroupRow(null)).id,
        userId: target.id,
        emailEnabled: false,
      }),
    result: hiddenUnless("organization admin"),
  },
  "addGroupMember (SBU)": {
    run: async (a) =>
      groupModule.addGroupMember(db(), a, {
        groupId: (await createGroupRow(sbuId)).id,
        userId: target.id,
        emailEnabled: false,
      }),
    result: hiddenUnless("SBU admin"),
  },
  "removeGroupMember (organization)": {
    run: async (a) =>
      groupModule.removeGroupMember(db(), a, {
        groupId: (await createGroupRow(null, [target])).id,
        userId: target.id,
      }),
    result: hiddenUnless("organization admin"),
  },
  "removeGroupMember (SBU)": {
    run: async (a) =>
      groupModule.removeGroupMember(db(), a, {
        groupId: (await createGroupRow(sbuId, [target])).id,
        userId: target.id,
      }),
    result: hiddenUnless("SBU admin"),
  },
  listSpaces: { run: (a) => spaceModule.listSpaces(db(), a), result: () => "allowed" },
  // Lists only spaces the actor can make pages in, checked in moves-copies.test.ts.
  listPlacementSpaces: { run: (a) => spaceModule.listPlacementSpaces(db(), a), result: () => "allowed" },
  getSpace: { run: (a) => spaceModule.getSpace(db(), a, spaceId), result: viewers },
  "getSpace (hidden)": {
    run: (a) => spaceModule.getSpace(db(), a, hiddenSpaceId),
    result: hiddenUnless("SBU admin"),
  },
  "getSpace (personal)": {
    run: (a) => spaceModule.getSpace(db(), a, personalSpaceId),
    result: () => "not_found",
  },
  "getSpace (missing)": {
    run: (a) => spaceModule.getSpace(db(), a, missing),
    result: () => "not_found",
  },
  createSpace: {
    run: (a) =>
      spaceModule.createSpace(db(), a, { sbuId, name: `S ${randomUUID()}`, description: "" }),
    result: sbuAdminOnly,
  },
  updateSpace: {
    run: (a) =>
      spaceModule.updateSpace(db(), a, { spaceId, description: "x", expectedVersion: 99 }),
    result: administrators,
  },
  getSpaceAccess: {
    run: (a) => spaceModule.getSpaceAccess(db(), a, spaceId),
    result: administrators,
  },
  setSpaceAccess: {
    run: (a) =>
      spaceModule.setSpaceAccess(db(), a, {
        spaceId,
        principal: { type: "user", id: target.id },
        permissions: ["space.view"],
        expectedVersion: 99,
      }),
    result: administrators,
  },
  "setSpaceAccess (hidden)": {
    run: (a) =>
      spaceModule.setSpaceAccess(db(), a, {
        spaceId: hiddenSpaceId,
        principal: { type: "user", id: target.id },
        permissions: ["space.view"],
        expectedVersion: 99,
      }),
    result: hiddenUnless("SBU admin"),
  },
  searchPeople: {
    run: (a) => spaceModule.searchPeople(db(), a, "test"),
    result: (p) =>
      ["organization admin", "SBU admin", "other SBU's admin", "space administrator"].includes(p)
        ? "allowed"
        : "forbidden",
  },
};

function managesPeople(person: Who): Result {
  return person === "SBU admin" || person === "organization admin" ? "allowed" : "forbidden";
}
function sbuAdminOnly(person: Who): Result {
  return person === "SBU admin" ? "allowed" : "forbidden";
}
function hiddenUnless(allowed: Who) {
  return (person: Who): Result => (person === allowed ? "allowed" : "not_found");
}
function viewers(person: Who): Result {
  return canView.includes(person) ? "allowed" : "not_found";
}
function administrators(person: Who): Result {
  if (person === "SBU admin" || person === "space administrator") return "allowed";
  return canView.includes(person) ? "forbidden" : "not_found";
}

beforeAll(async () => {
  const people = {} as Record<Who, Awaited<ReturnType<typeof createUser>>>;
  for (const name of who) {
    people[name] = await createUser({ admin: name === "organization admin" });
  }
  target = await createUser();
  const sbu = await createSbuRow(
    [people.member, target],
    [
      people["SBU admin"],
      people["deactivated SBU admin"],
      people["ended session of SBU admin"],
    ],
  );
  const other = await createSbuRow([people["other SBU's member"]], [people["other SBU's admin"]]);
  sbuId = sbu.id;
  const group = await createGroupRow(null, [people["person with a group grant"]]);
  organizationGroupId = (await createGroupRow(null)).id;
  sbuGroupId = (await createGroupRow(sbuId)).id;

  spaceId = (await createSpaceRow(sbuId)).id;
  await grant(spaceId, { type: "sbu", id: sbuId }, "space.view", "space.edit");
  await grant(spaceId, { type: "sbu", id: other.id }, "space.view");
  await grant(spaceId, { type: "group", id: group.id }, "space.comment");
  await grant(
    spaceId,
    { type: "user", id: people["person with a direct grant"].id },
    "space.delete",
  );
  await grant(spaceId, { type: "user", id: people["space administrator"].id }, "space.administer");
  hiddenSpaceId = (await createSpaceRow(sbuId)).id;
  personalSpaceId = (await createPersonalSpaceRow(target)).id;

  for (const name of who) actors[name] = name === "anonymous" ? null : await actorFor(people[name]);
  await db()
    .update(users)
    .set({ status: "deactivated" })
    .where(eq(users.id, people["deactivated SBU admin"].id));
  await db()
    .update(userSessions)
    .set({ endedAt: new Date() })
    .where(eq(userSessions.id, actors["ended session of SBU admin"]!.sessionId));
});

it("covers every exported operation", () => {
  const exported = [sbuModule, groupModule, spaceModule].flatMap((module) =>
    Object.entries(module)
      .filter(([, value]) => typeof value === "function")
      .map(([name]) => name),
  );
  const covered = new Set(Object.keys(operations).map((name) => name.split(" ")[0]));
  expect([...covered].sort()).toEqual(exported.sort());
});

async function outcome(run: Run, actor: Actor | null): Promise<Result> {
  try {
    await run(actor);
    return "allowed";
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    const { code } = error;
    if (code === "conflict" || code === "validation_failed") return "allowed";
    return code as Result;
  }
}

describe.each(who)("%s", (person) => {
  it.each(Object.keys(operations))("%s", async (name) => {
    const { run, result } = operations[name];
    expect(await outcome(run, actors[person])).toBe(
      signedOut.includes(person) ? "unauthenticated" : result(person),
    );
  });
});

it("hidden and missing spaces give exactly the same error", async () => {
  const errorOf = async (id: string) =>
    spaceModule.getSpace(db(), actors["person with no access"], id).then(
      () => undefined,
      (error: AppError) => ({ code: error.code, message: error.message, name: error.name }),
    );
  expect(await errorOf(hiddenSpaceId)).toEqual(await errorOf(missing));
  expect(await errorOf(hiddenSpaceId)).toMatchObject({ code: "not_found" });
});

it.each([...who].filter((name) => !signedOut.includes(name)))(
  "%s sees in the list exactly what they may view",
  async (person) => {
    const listed = (await spaceModule.listSpaces(db(), actors[person])).map(({ id }) => id);
    expect(listed.includes(spaceId)).toBe(canView.includes(person));
    expect(listed.includes(hiddenSpaceId)).toBe(person === "SBU admin");
    expect(listed.includes(personalSpaceId)).toBe(false);
  },
);
