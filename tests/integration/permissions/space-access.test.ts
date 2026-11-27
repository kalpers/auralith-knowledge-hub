import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";

import { getDatabase } from "@/db";
import { groupMemberships, sbuMemberships, spaces, users } from "@/db/schema";
import { withTransaction } from "@/infrastructure/transactions/with-transaction";
import { getSpacePermissions, spaceFilter } from "@/modules/permissions/space-access";
import {
  GRANTABLE_PERMISSIONS,
  type GrantablePermission,
  type SpacePermission,
  type SpacePrincipal,
} from "@/modules/permissions/space-permissions";

import { createUser } from "../../helpers/accounts";
import {
  createGroupRow,
  createPersonalSpaceRow,
  createSbuRow,
  createSpaceRow,
  grant,
} from "../../helpers/spaces";

const check = (userId: string, spaceId: string) =>
  withTransaction(getDatabase(), (tx) => getSpacePermissions(tx, userId, spaceId));

// Written apart from the engine's own table, so a mistake in one shows.
const ALL: SpacePermission[] = [
  "space.view",
  "space.comment",
  "space.edit",
  "space.delete",
  "space.export",
  "space.administer",
  "space.remove-access",
  "space.manage-templates",
];
function expected(granted: GrantablePermission[], archived: boolean): Set<SpacePermission> {
  const result = new Set<SpacePermission>();
  for (const permission of granted) {
    result.add("space.view");
    result.add(permission);
    if (permission === "space.administer") ALL.forEach((item) => result.add(item));
  }
  if (archived) {
    for (const item of ["space.comment", "space.edit", "space.delete", "space.administer", "space.manage-templates"] as const) {
      result.delete(item);
    }
  }
  return result;
}

let person: Awaited<ReturnType<typeof createUser>>;
let stranger: typeof person;
let owning: Awaited<ReturnType<typeof createSbuRow>>;
let other: typeof owning;
let principals: Record<string, SpacePrincipal>;

beforeAll(async () => {
  person = await createUser();
  stranger = await createUser();
  owning = await createSbuRow([person]);
  other = await createSbuRow([person]);
  principals = {
    user: { type: "user", id: person.id },
    "owning SBU": { type: "sbu", id: owning.id },
    "other SBU": { type: "sbu", id: other.id },
    "organization group": { type: "group", id: (await createGroupRow(null, [person])).id },
    "SBU group": { type: "group", id: (await createGroupRow(owning.id, [person])).id },
  };
});

const names = ["user", "owning SBU", "other SBU", "organization group", "SBU group"];

describe.each(["active", "archived"] as const)("%s space", (status) => {
  it.each(names.flatMap((name) => GRANTABLE_PERMISSIONS.map((item) => [name, item] as const)))(
    "%s with %s",
    async (name, permission) => {
      const space = await createSpaceRow(owning.id, status);
      expect(await check(person.id, space.id)).toEqual(new Set());
      await grant(space.id, principals[name], permission);
      expect(await check(person.id, space.id)).toEqual(
        expected([permission], status === "archived"),
      );
      expect(await check(stranger.id, space.id)).toEqual(new Set());
    },
  );

  it("everyone gets view", async () => {
    const space = await createSpaceRow(owning.id, status);
    await grant(space.id, { type: "everyone" }, "space.view");
    expect(await check(stranger.id, space.id)).toEqual(new Set(["space.view"]));
  });

  it("SBU admins administer their own SBU's spaces without a grant", async () => {
    const admin = await createUser();
    const sbu = await createSbuRow([], [admin]);
    const mine = await createSpaceRow(sbu.id, status);
    const theirs = await createSpaceRow(owning.id, status);
    expect(await check(admin.id, mine.id)).toEqual(
      expected(["space.administer"], status === "archived"),
    );
    expect(await check(admin.id, theirs.id)).toEqual(new Set());
  });

  it("owners administer their personal space", async () => {
    const owner = await createUser();
    const space = await createPersonalSpaceRow(owner);
    await getDatabase().update(spaces).set({ status }).where(eq(spaces.id, space.id));
    expect(await check(owner.id, space.id)).toEqual(
      expected(["space.administer"], status === "archived"),
    );
    expect(await check(stranger.id, space.id)).toEqual(new Set());
  });
});

it.each(["invited", "deactivated"] as const)("a person who is %s has nothing", async (status) => {
  const user = await createUser();
  const sbu = await createSbuRow([], [user]);
  const space = await createSpaceRow(sbu.id);
  await grant(space.id, { type: "user", id: user.id }, "space.edit");
  await grant(space.id, { type: "everyone" }, "space.view");
  await getDatabase().update(users).set({ status }).where(eq(users.id, user.id));
  expect(await check(user.id, space.id)).toEqual(new Set());
});

it("organization admins get nothing from their role", async () => {
  const admin = await createUser({ admin: true });
  const space = await createSpaceRow(owning.id);
  await grant(space.id, principals["owning SBU"], ...GRANTABLE_PERMISSIONS);
  expect(await check(admin.id, space.id)).toEqual(new Set());
});

it("an SBU group gives nothing to someone outside the SBU, even with a stale row", async () => {
  const user = await createUser();
  const group = await createGroupRow(owning.id, [user]);
  const space = await createSpaceRow(owning.id);
  await grant(space.id, { type: "group", id: group.id }, "space.edit");
  expect(await check(user.id, space.id)).toEqual(new Set());
});

it("lists always equal single checks, with overlapping grants", async () => {
  const people = await Promise.all(Array.from({ length: 6 }, () => createUser()));
  const sbuList = [
    await createSbuRow([people[0], people[1]], [people[2]]),
    await createSbuRow([people[1], people[3]], [people[4]]),
  ];
  const groupList = [
    await createGroupRow(null, [people[0], people[5]]),
    await createGroupRow(sbuList[0].id, [people[1]]),
  ];
  const choices: SpacePrincipal[] = [
    ...people.map((user) => ({ type: "user" as const, id: user.id })),
    ...sbuList.map((sbu) => ({ type: "sbu" as const, id: sbu.id })),
    ...groupList.map((group) => ({ type: "group" as const, id: group.id })),
  ];
  // A fixed sequence, so a failure can be repeated.
  let seed = 42;
  const next = (limit: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % limit;

  const spaceIds: string[] = [];
  for (let i = 0; i < 24; i += 1) {
    const space = await createSpaceRow(sbuList[next(2)].id, next(4) === 0 ? "archived" : "active");
    spaceIds.push(space.id);
    if (next(5) === 0) await grant(space.id, { type: "everyone" }, "space.view");
    for (const choice of choices) {
      if (next(3) === 0) await grant(space.id, choice, GRANTABLE_PERMISSIONS[next(6)]);
    }
  }
  for (const user of people) spaceIds.push((await createPersonalSpaceRow(user)).id);

  for (const user of people) {
    const single = new Map<string, Set<SpacePermission>>();
    for (const id of spaceIds) single.set(id, await check(user.id, id));
    for (const permission of ALL) {
      const listed = await getDatabase()
        .select({ id: spaces.id })
        .from(spaces)
        .where(spaceFilter(user.id, permission));
      const listedIds = new Set(listed.map(({ id }) => id));
      for (const id of spaceIds) {
        expect(listedIds.has(id), `${permission} ${id}`).toBe(single.get(id)!.has(permission));
      }
    }
  }
});

it("removal of a membership ends access at the next check", async () => {
  const user = await createUser();
  const sbu = await createSbuRow([user]);
  const group = await createGroupRow(null, [user]);
  const space = await createSpaceRow(sbu.id);
  await grant(space.id, { type: "sbu", id: sbu.id }, "space.view");
  await grant(space.id, { type: "group", id: group.id }, "space.comment");
  expect((await check(user.id, space.id)).size).toBe(2);
  await getDatabase().delete(groupMemberships).where(eq(groupMemberships.userId, user.id));
  expect(await check(user.id, space.id)).toEqual(new Set(["space.view"]));
  await getDatabase().delete(sbuMemberships).where(eq(sbuMemberships.userId, user.id));
  expect(await check(user.id, space.id)).toEqual(new Set());
});
