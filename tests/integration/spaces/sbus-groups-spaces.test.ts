import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";

import { getDatabase } from "@/db";
import {
  accountNotices,
  auditEvents,
  groupMemberships,
  outboxEvents,
  sbuMemberships,
  spaceGrants,
  spaces,
} from "@/db/schema";
import { completeLink } from "@/modules/auth/account-links";
import { changeMyName } from "@/modules/auth/account";
import {
  addGroupMember,
  createGroup,
  deleteGroup,
  getGroup,
  renameGroup,
} from "@/modules/groups/groups";
import { anonymizeUser, deactivateUser, getUser, inviteUser, reactivateUser } from "@/modules/organization/users";
import type { Actor } from "@/modules/permissions/authorize";
import {
  addSbuMember,
  createSbu,
  listSbuMembers,
  removeSbuMember,
  renameSbu,
  renewSbuInvitation,
  reviewSbuAccess,
  setSbuRole,
} from "@/modules/sbus/sbus";
import { ensurePersonalSpaces } from "@/modules/spaces/personal-spaces";
import {
  createSpace,
  getSpace,
  getSpaceAccess,
  listSpaces,
  searchPeople,
  setSpaceAccess,
  updateSpace,
} from "@/modules/spaces/spaces";
import type { GrantablePermission, SpacePrincipal } from "@/modules/permissions/space-permissions";

import { actorFor, auditOf, createUser } from "../../helpers/accounts";
import {
  createGroupRow,
  createPersonalSpaceRow,
  createSbuRow,
  createSpaceRow,
  grant,
} from "../../helpers/spaces";

const db = () => getDatabase();
const newEmail = () => `${randomUUID()}@example.com`;
const conflict = { code: "conflict" };
const notFound = { code: "not_found" };

let organizationAdmin: Actor;
let adminUser: Awaited<ReturnType<typeof createUser>>;
let admin: Actor;
let sbu: Awaited<ReturnType<typeof createSbuRow>>;

beforeEach(async () => {
  organizationAdmin = await actorFor(await createUser({ admin: true }));
  adminUser = await createUser();
  admin = await actorFor(adminUser);
  sbu = await createSbuRow([], [adminUser]);
});

const add = (actor: Actor, sbuId: string, email: string, delivery: "shown" | "email" = "shown") =>
  addSbuMember(db(), actor, { sbuId, email, name: "New Person", delivery, emailEnabled: false });
const accept = (link: string | undefined) =>
  completeLink(db(), {
    purpose: "invitation",
    token: link!.split("#")[1],
    password: "another good passphrase",
    emailEnabled: false,
    requestId: randomUUID(),
  });
const noticesOf = async (userId: string) =>
  (await db().select().from(accountNotices).where(eq(accountNotices.userId, userId))).map(
    ({ kind }) => kind,
  );
const newSpace = (actor = admin, sbuId = sbu.id, name = `Space ${randomUUID()}`) =>
  createSpace(db(), actor, { sbuId, name, description: "" });
const setAccess = async (
  actor: Actor,
  spaceId: string,
  principal: SpacePrincipal,
  permissions: GrantablePermission[],
) =>
  setSpaceAccess(db(), actor, {
    spaceId,
    principal,
    permissions,
    expectedVersion: (await db().select().from(spaces).where(eq(spaces.id, spaceId)))[0].version,
  });

describe("SBUs", () => {
  it("are created with unique names and renamed with a version check", async () => {
    const name = `Name ${randomUUID()}`;
    const id = await createSbu(db(), organizationAdmin, name);
    await expect(createSbu(db(), organizationAdmin, name.toUpperCase())).rejects.toMatchObject(conflict);
    const rename = (value: string) =>
      renameSbu(db(), organizationAdmin, { sbuId: id, name: value, expectedVersion: 1 });
    await expect(rename(sbu.name)).rejects.toMatchObject(conflict);
    await rename(`${name} 2`);
    await expect(rename(`${name} 3`)).rejects.toMatchObject(conflict);
    expect(await auditOf(id)).toEqual(["sbus.created", "sbus.renamed"]);
  });

  it("gives an invited person nothing until they accept, then a personal space", async () => {
    const { outcome, link } = await add(admin, sbu.id, newEmail());
    expect(outcome).toBe("invited");
    const [member] = (await listSbuMembers(db(), admin, sbu.id)).filter(
      ({ status }) => status === "invited",
    );
    await accept(link);
    expect((await listSbuMembers(db(), admin, sbu.id)).find(({ userId }) => userId === member.userId)).toMatchObject({
      status: "active",
      role: "member",
    });
    const owned = await db().select().from(spaces).where(eq(spaces.ownerUserId, member.userId));
    expect(owned).toMatchObject([{ type: "personal", status: "active", sbuId: null, name: null }]);
  });

  it("adds an active person at once, and refuses repeats and people who left", async () => {
    const user = await createUser();
    expect(await add(admin, sbu.id, user.email)).toEqual({ outcome: "added" });
    await expect(add(admin, sbu.id, user.email)).rejects.toMatchObject(conflict);
    const gone = await createUser({ status: "deactivated" });
    await expect(add(admin, sbu.id, gone.email)).rejects.toMatchObject(conflict);
  });

  it("rolls back an invitation whose delivery is refused", async () => {
    const email = newEmail();
    await expect(add(admin, sbu.id, email, "email")).rejects.toMatchObject(conflict);
    expect((await add(admin, sbu.id, email)).outcome).toBe("invited");
  });

  it("protects its last active admin from SBU admins, not from organization admins", async () => {
    const demote = (actor: Actor) =>
      setSbuRole(db(), actor, {
        sbuId: sbu.id,
        userId: adminUser.id,
        role: "member",
        emailEnabled: false,
      });
    await expect(demote(admin)).rejects.toMatchObject(conflict);
    await expect(
      removeSbuMember(db(), admin, { sbuId: sbu.id, userId: adminUser.id }),
    ).rejects.toMatchObject(conflict);
    await demote(organizationAdmin);
  });

  it("keeps one admin when two remove each other at once", async () => {
    const otherUser = await createUser();
    await add(admin, sbu.id, otherUser.email);
    await setSbuRole(db(), admin, {
      sbuId: sbu.id,
      userId: otherUser.id,
      role: "admin",
      emailEnabled: false,
    });
    const other = await actorFor(otherUser);
    const results = await Promise.allSettled([
      removeSbuMember(db(), admin, { sbuId: sbu.id, userId: otherUser.id }),
      removeSbuMember(db(), other, { sbuId: sbu.id, userId: adminUser.id }),
    ]);
    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
  });
});

describe("taking over an invited account (D16)", () => {
  it("renews only while this SBU is the person's only access", async () => {
    await add(admin, sbu.id, newEmail());
    const member = (await listSbuMembers(db(), admin, sbu.id)).find((m) => m.status === "invited")!;
    const renew = () =>
      renewSbuInvitation(db(), admin, {
        sbuId: sbu.id,
        userId: member.userId,
        delivery: "shown",
        emailEnabled: false,
      });
    expect((await renew()).link).toBeDefined();

    const otherUser = await createUser();
    const otherSbu = await createSbuRow([], [otherUser]);
    await add(await actorFor(otherUser), otherSbu.id, member.email!);
    await expect(renew()).rejects.toMatchObject(conflict);
  });

  it("cancels a link already handed over when another SBU adds the person", async () => {
    const email = newEmail();
    const { link } = await add(admin, sbu.id, email);
    const otherUser = await createUser();
    const otherSbu = await createSbuRow([], [otherUser]);
    expect((await add(await actorFor(otherUser), otherSbu.id, email)).outcome).toBe("added");
    await expect(accept(link)).rejects.toMatchObject(notFound);
  });

  it.each(["group", "grant", "role"] as const)("refuses when they have a %s", async (kind) => {
    const { userId } = await inviteUser(db(), organizationAdmin, {
      email: newEmail(),
      name: "Person",
      delivery: "shown",
      emailEnabled: false,
    });
    const organizationId = sbu.organizationId;
    await db().insert(sbuMemberships).values({ organizationId, sbuId: sbu.id, userId });
    if (kind === "group") await createGroupRow(null, [{ id: userId }]);
    if (kind === "grant") {
      await grant((await createSpaceRow(sbu.id)).id, { type: "user", id: userId }, "space.view");
    }
    if (kind === "role") {
      const { organizationRoleAssignments } = await import("@/db/schema");
      await db().insert(organizationRoleAssignments).values({ organizationId, userId, role: "admin" });
    }
    await expect(
      renewSbuInvitation(db(), admin, {
        sbuId: sbu.id,
        userId,
        delivery: "shown",
        emailEnabled: false,
      }),
    ).rejects.toMatchObject(conflict);
  });
});

describe("organization admins giving themselves access (C2)", () => {
  it("is audited and tells the SBU's admins, for membership and admin", async () => {
    const self = await createUser({ admin: true });
    const actor = await actorFor(self);
    await add(actor, sbu.id, self.email);
    await setSbuRole(db(), actor, {
      sbuId: sbu.id,
      userId: self.id,
      role: "admin",
      emailEnabled: true,
    });
    expect(
      (await auditOf(sbu.id)).filter((event) => event === "sbus.access-self-granted"),
    ).toHaveLength(2);
    expect(await noticesOf(adminUser.id)).toEqual(["admin_self_access", "admin_self_access"]);
    const queued = await db().select().from(outboxEvents);
    expect(
      queued.some(({ payload }) => payload.userId === adminUser.id && payload.kind === "admin_self_access"),
    ).toBe(true);
    expect(await noticesOf(self.id)).toEqual([]);
  });

  it("is audited for a group, and tells those whose spaces it opens", async () => {
    const self = await createUser({ admin: true });
    const owner = await createUser();
    const group = await createGroupRow(null);
    await grant((await createSpaceRow(sbu.id)).id, { type: "group", id: group.id }, "space.view");
    await grant((await createPersonalSpaceRow(owner)).id, { type: "group", id: group.id }, "space.view");
    const unrelated = await createUser();
    await createSbuRow([], [unrelated]);
    await addGroupMember(db(), await actorFor(self), {
      groupId: group.id,
      userId: self.id,
      emailEnabled: false,
    });
    expect(await auditOf(group.id)).toContain("groups.access-self-granted");
    expect(await noticesOf(adminUser.id)).toEqual(["admin_self_access"]);
    expect(await noticesOf(owner.id)).toEqual(["admin_self_access"]);
    expect(await noticesOf(unrelated.id)).toEqual([]);
  });

  it("adding someone else is ordinary", async () => {
    const user = await createUser();
    await add(organizationAdmin, sbu.id, user.email);
    expect(await noticesOf(adminUser.id)).toEqual([]);
  });
});

describe("groups", () => {
  it("SBU groups take only SBU members, and org groups only active people", async () => {
    const outsider = await createUser();
    const invited = await createUser({ status: "invited" });
    const sbuGroup = await createGroup(db(), admin, { sbuId: sbu.id, name: "Writers" });
    const organizationGroup = await createGroup(db(), organizationAdmin, {
      sbuId: null,
      name: `Group ${randomUUID()}`,
    });
    const join = (actor: Actor, groupId: string, userId: string) =>
      addGroupMember(db(), actor, { groupId, userId, emailEnabled: false });
    await expect(join(admin, sbuGroup, outsider.id)).rejects.toMatchObject(notFound);
    await expect(join(organizationAdmin, organizationGroup, invited.id)).rejects.toMatchObject(notFound);
    await join(organizationAdmin, organizationGroup, outsider.id);
    await expect(join(organizationAdmin, organizationGroup, outsider.id)).rejects.toMatchObject(conflict);
  });

  it("names are unique within an SBU only", async () => {
    await createGroup(db(), admin, { sbuId: sbu.id, name: "Same" });
    await expect(createGroup(db(), admin, { sbuId: sbu.id, name: "same" })).rejects.toMatchObject(conflict);
    const otherUser = await createUser();
    const otherSbu = await createSbuRow([], [otherUser]);
    const id = await createGroup(db(), await actorFor(otherUser), { sbuId: otherSbu.id, name: "Same" });
    expect((await getGroup(db(), await actorFor(otherUser), id)).name).toBe("Same");
    const second = await createGroup(db(), admin, { sbuId: sbu.id, name: "Second" });
    await expect(
      renameGroup(db(), admin, { groupId: second, name: "SAME", expectedVersion: 1 }),
    ).rejects.toMatchObject(conflict);
  });

  it("deleting one ends access through it at once", async () => {
    const user = await createUser();
    const actor = await actorFor(user);
    const group = await createGroupRow(null, [user]);
    const space = await createSpaceRow(sbu.id);
    await grant(space.id, { type: "group", id: group.id }, "space.view");
    await getSpace(db(), actor, space.id);
    expect((await getGroup(db(), organizationAdmin, group.id)).spaceCount).toBe(1);
    await deleteGroup(db(), organizationAdmin, group.id);
    await expect(getSpace(db(), actor, space.id)).rejects.toMatchObject(notFound);
  });

  it("leaves nothing behind when granted and deleted at once", async () => {
    const spaceId = await newSpace();
    const group = await createGroupRow(sbu.id);
    await Promise.allSettled([
      deleteGroup(db(), admin, group.id),
      setAccess(admin, spaceId, { type: "group", id: group.id }, ["space.view"]),
    ]);
    expect(
      await db().select().from(spaceGrants).where(eq(spaceGrants.groupId, group.id)),
    ).toHaveLength(0);
  });
});

describe("leaving an SBU (10.8)", () => {
  it("ends SBU and SBU group access and lists what remains", async () => {
    const user = await createUser();
    const actor = await actorFor(user);
    await add(admin, sbu.id, user.email);
    const group = await createGroupRow(sbu.id, [user]);
    const organizationGroup = await createGroupRow(null, [user]);
    const [viaSbu, viaGroup, direct, viaOrganization] = await Promise.all(
      [1, 2, 3, 4].map(() => createSpaceRow(sbu.id)),
    );
    await grant(viaSbu.id, { type: "sbu", id: sbu.id }, "space.view");
    await grant(viaGroup.id, { type: "group", id: group.id }, "space.view");
    await grant(direct.id, { type: "user", id: user.id }, "space.view");
    await grant(viaOrganization.id, { type: "group", id: organizationGroup.id }, "space.view");

    await removeSbuMember(db(), admin, { sbuId: sbu.id, userId: user.id });
    for (const space of [viaSbu, viaGroup]) {
      await expect(getSpace(db(), actor, space.id)).rejects.toMatchObject(notFound);
    }
    const review = await reviewSbuAccess(db(), admin, { sbuId: sbu.id, userId: user.id });
    expect(review.isMember).toBe(false);
    expect(review.grants.map(({ spaceId, through }) => [spaceId, through]).sort()).toEqual(
      [
        [direct.id, "direct"],
        [viaOrganization.id, "organization group"],
      ].sort(),
    );
    await setAccess(admin, direct.id, { type: "user", id: user.id }, []);
    await expect(getSpace(db(), actor, direct.id)).rejects.toMatchObject(notFound);
  });

  it("doesn't show someone with no connection to the SBU", async () => {
    const stranger = await createUser();
    await expect(
      reviewSbuAccess(db(), admin, { sbuId: sbu.id, userId: stranger.id }),
    ).rejects.toMatchObject(notFound);
  });

  it("never leaves a group membership behind when joining at the same time", async () => {
    for (let i = 0; i < 5; i += 1) {
      const user = await createUser();
      await add(admin, sbu.id, user.email);
      const group = await createGroupRow(sbu.id);
      await Promise.allSettled([
        addGroupMember(db(), admin, { groupId: group.id, userId: user.id, emailEnabled: false }),
        removeSbuMember(db(), admin, { sbuId: sbu.id, userId: user.id }),
      ]);
      expect(
        await db().select().from(groupMemberships).where(eq(groupMemberships.userId, user.id)),
      ).toHaveLength(0);
    }
  });
});

describe("spaces", () => {
  it("start with view, comment and edit for the SBU, and audit the SBU", async () => {
    const id = await newSpace();
    const { entries } = await getSpaceAccess(db(), admin, id);
    expect(entries).toEqual([
      {
        principal: { type: "sbu", id: sbu.id },
        name: sbu.name,
        permissions: ["space.view", "space.comment", "space.edit"],
      },
    ]);
    const [event] = await db().select().from(auditEvents).where(eq(auditEvents.targetId, id));
    expect(event).toMatchObject({ event: "spaces.created", sbuId: sbu.id });
  });

  it("have unique names within an SBU, even when created at once", async () => {
    const name = `Same ${randomUUID()}`;
    const results = await Promise.allSettled([1, 2, 3].map(() => newSpace(admin, sbu.id, name)));
    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    const otherUser = await createUser();
    const other = await createSbuRow([], [otherUser]);
    await newSpace(await actorFor(otherUser), other.id, name);
  });

  it("are renamed by SBU admins only, so a taken hidden name isn't revealed", async () => {
    const [id, hidden] = [await newSpace(), `Hidden ${randomUUID()}`];
    await newSpace(admin, sbu.id, hidden);
    const delegate = await createUser();
    await setAccess(admin, id, { type: "user", id: delegate.id }, ["space.view", "space.administer"]);
    const actor = await actorFor(delegate);
    const { version, name } = await getSpace(db(), actor, id);
    const update = (by: Actor, newName: string, expectedVersion = version) =>
      updateSpace(db(), by, { spaceId: id, name: newName, description: "d", expectedVersion });
    for (const newName of [hidden, "Free name"]) {
      await expect(update(actor, newName)).rejects.toMatchObject({ code: "forbidden" });
    }
    await update(actor, name);
    await expect(update(admin, hidden, version + 1)).rejects.toMatchObject(conflict);
    await expect(update(admin, name, version)).rejects.toMatchObject(conflict);
    await update(admin, "Free name", version + 1);
  });

  it("share with another SBU up to edit, and with everyone to view", async () => {
    const id = await newSpace();
    const user = await createUser();
    const actor = await actorFor(user);
    const other = await createSbuRow([user]);
    const otherSbu: SpacePrincipal = { type: "sbu", id: other.id };
    await expect(getSpace(db(), actor, id)).rejects.toMatchObject(notFound);
    await expect(
      setAccess(admin, id, otherSbu, ["space.view", "space.export"]),
    ).rejects.toMatchObject({ code: "validation_failed" });
    await setAccess(admin, id, otherSbu, ["space.view", "space.comment", "space.edit"]);
    expect((await getSpace(db(), actor, id)).permissions).toContain("space.edit");
    await setAccess(admin, id, otherSbu, []);
    await expect(getSpace(db(), actor, id)).rejects.toMatchObject(notFound);

    await setAccess(admin, id, { type: "everyone" }, ["space.view"]);
    const stranger = await actorFor(await createUser());
    expect((await getSpace(db(), stranger, id)).permissions).toEqual(["space.view"]);
    expect((await listSpaces(db(), stranger)).find((space) => space.id === id)?.everyone).toBe(true);
  });

  it("refuse another SBU's group, and people who aren't active", async () => {
    const id = await newSpace();
    const other = await createSbuRow();
    const group = await createGroupRow(other.id);
    const gone = await createUser({ status: "deactivated" });
    for (const principal of [
      { type: "group", id: group.id },
      { type: "user", id: gone.id },
      { type: "sbu", id: randomUUID() },
    ] as SpacePrincipal[]) {
      await expect(setAccess(admin, id, principal, ["space.view"])).rejects.toMatchObject(notFound);
    }
  });

  it("change access with a version check, audited with IDs only", async () => {
    const id = await newSpace();
    const user = await createUser({ name: "Very Findable" });
    const principal: SpacePrincipal = { type: "user", id: user.id };
    const { version } = await getSpaceAccess(db(), admin, id);
    const change = (permissions: GrantablePermission[]) =>
      setSpaceAccess(db(), admin, { spaceId: id, principal, permissions, expectedVersion: version });
    const results = await Promise.allSettled([
      change(["space.view"]),
      change(["space.view", "space.edit"]),
    ]);
    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    const [event] = await db()
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.targetId, id), eq(auditEvents.event, "spaces.access-changed")));
    expect(event).toMatchObject({
      sbuId: sbu.id,
      details: { principalType: "user", principalId: user.id, before: [] },
    });
    expect(JSON.stringify(event)).not.toContain("Findable");
  });

  it("archived ones refuse new access but allow removal", async () => {
    const space = await createSpaceRow(sbu.id, "archived");
    const user = await createUser();
    await grant(space.id, { type: "user", id: user.id }, "space.view");
    const principal: SpacePrincipal = { type: "user", id: user.id };
    await expect(
      setAccess(admin, space.id, principal, ["space.view", "space.edit"]),
    ).rejects.toMatchObject({ code: "forbidden" });
    await setAccess(admin, space.id, principal, []);
    await expect(setAccess(admin, space.id, principal, [])).rejects.toMatchObject(notFound);
  });
});

describe("personal spaces", () => {
  it("are shared by their owner, never to administer, and named after them", async () => {
    const owner = await createUser({ name: "Olive Owner" });
    const actor = await actorFor(owner);
    const space = await createPersonalSpaceRow(owner);
    const reader = await createUser();
    const readerActor = await actorFor(reader);
    const principal: SpacePrincipal = { type: "user", id: reader.id };
    await expect(
      setAccess(actor, space.id, principal, ["space.view", "space.administer"]),
    ).rejects.toMatchObject({ code: "validation_failed" });
    await setAccess(actor, space.id, principal, ["space.view"]);
    expect((await getSpace(db(), readerActor, space.id)).name).toBe("Olive Owner (personal space)");
    await changeMyName(db(), actor, "Olive Renamed");
    expect((await getSpace(db(), readerActor, space.id)).name).toContain("Olive Renamed");
    await expect(
      updateSpace(db(), actor, {
        spaceId: space.id,
        name: "Custom",
        description: "",
        expectedVersion: 2,
      }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("are created once for everyone active", async () => {
    const user = await createUser();
    const invited = await createUser({ status: "invited" });
    await Promise.all([ensurePersonalSpaces(db()), ensurePersonalSpaces(db())]);
    const owned = (id: string) => db().select().from(spaces).where(eq(spaces.ownerUserId, id));
    expect(await owned(user.id)).toHaveLength(1);
    expect(await owned(invited.id)).toHaveLength(0);
  });

  it("are archived on deactivation and come back on reactivation, with SBU admin roles removed", async () => {
    const owner = await createUser();
    const reader = await createUser();
    const readerActor = await actorFor(reader);
    const space = await createPersonalSpaceRow(owner);
    await grant(space.id, { type: "user", id: reader.id }, "space.view", "space.edit");
    const led = await createSbuRow([], [owner]);
    const direct = await createSpaceRow(sbu.id);
    await grant(direct.id, { type: "user", id: owner.id }, "space.view");
    await createGroupRow(null, [owner]);

    await deactivateUser(db(), organizationAdmin, owner.id);
    expect((await getSpace(db(), readerActor, space.id)).permissions).toEqual(["space.view"]);
    expect(await auditOf(led.id)).toContain("sbus.admin-removed");
    expect(await getUser(db(), organizationAdmin, owner.id)).toMatchObject({
      sbuNames: [led.name],
      groupCount: 1,
      directGrantCount: 1,
    });

    await reactivateUser(db(), organizationAdmin, owner.id);
    expect((await getSpace(db(), readerActor, space.id)).permissions).toContain("space.edit");
    const [membership] = await db()
      .select()
      .from(sbuMemberships)
      .where(eq(sbuMemberships.userId, owner.id));
    expect(membership.role).toBe("member");
  });

  it("lose the owner's name, memberships and grants on anonymizing", async () => {
    const owner = await createUser({ name: "Very Findable" });
    const reader = await createUser();
    const space = await createPersonalSpaceRow(owner);
    await grant(space.id, { type: "user", id: reader.id }, "space.view");
    await createSbuRow([owner]);
    await createGroupRow(null, [owner]);
    await grant((await createSpaceRow(sbu.id)).id, { type: "user", id: owner.id }, "space.view");
    await deactivateUser(db(), organizationAdmin, owner.id);
    await anonymizeUser(db(), organizationAdmin, owner.id);
    expect((await getSpace(db(), await actorFor(reader), space.id)).name).toBe(
      "Former user (personal space)",
    );
    expect(await getUser(db(), organizationAdmin, owner.id)).toMatchObject({
      sbuNames: [],
      groupCount: 0,
      directGrantCount: 0,
    });
  });
});

describe("finding people", () => {
  it("needs two characters, finds active people only and treats wildcards as text", async () => {
    const tag = randomUUID().slice(0, 8);
    for (let i = 0; i < 12; i += 1) await createUser({ name: `Zed ${tag}` });
    await createUser({ name: `Zed ${tag} gone`, status: "deactivated" });
    expect(await searchPeople(db(), admin, "z")).toEqual([]);
    const found = await searchPeople(db(), admin, ` zed ${tag} `);
    expect(found).toHaveLength(10);
    expect(found.every(({ name }) => !name.includes("gone"))).toBe(true);
    for (const wildcard of ["%%", "__", "\\\\"]) {
      expect(await searchPeople(db(), admin, wildcard)).toEqual([]);
    }
  });
});
