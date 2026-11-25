import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";

import { getDatabase } from "@/db";
import { pages, spaces } from "@/db/schema";
import { withTransaction } from "@/infrastructure/transactions/with-transaction";
import type { Actor } from "@/modules/permissions/authorize";
import { getPagePermissions, pageFilter, type PagePermission } from "@/modules/permissions/page-access";
import { GRANTABLE_PERMISSIONS, type GrantablePermission } from "@/modules/permissions/space-permissions";

import { actorFor, createUser } from "../../helpers/accounts";
import { makePage, restrict } from "../../helpers/pages";
import { createGroupRow, createSbuRow, createSpaceRow, grant } from "../../helpers/spaces";

const ALL: PagePermission[] = ["page.view", "page.comment", "page.edit", "page.delete", "page.export"];
const check = (userId: string, pageId: string) =>
  withTransaction(getDatabase(), (tx) => getPagePermissions(tx, userId, pageId));

let author: Actor;
let person: Awaited<ReturnType<typeof createUser>>;
let sbu: Awaited<ReturnType<typeof createSbuRow>>;

beforeAll(async () => {
  const authorUser = await createUser();
  author = await actorFor(authorUser);
  person = await createUser();
  sbu = await createSbuRow([], [authorUser]);
});

// Written apart from the engine, so a mistake in one shows.
type Case = {
  granted: GrantablePermission[];
  published: boolean;
  inView: boolean[]; // for each view restriction on the page or an ancestor
  inEdit: boolean[]; // for each edit restriction on the page itself
  archived?: boolean;
};
function expected(test: Case): Set<PagePermission> {
  const has = (name: GrantablePermission) =>
    test.granted.includes(name) || test.granted.includes("space.administer");
  const result = new Set<PagePermission>();
  if (test.granted.length === 0 || test.inView.includes(false)) return result;
  const canEdit = has("space.edit") && !test.archived && !test.inEdit.includes(false);
  if (!test.published && !canEdit) return result;
  result.add("page.view");
  if (has("space.comment") && !test.archived) result.add("page.comment");
  if (has("space.export")) result.add("page.export");
  if (canEdit) result.add("page.edit");
  if (canEdit && has("space.delete")) result.add("page.delete");
  return result;
}

const grants: GrantablePermission[][] = [
  [],
  ...GRANTABLE_PERMISSIONS.map((item) => [item]),
  ["space.edit", "space.delete"],
  ["space.comment", "space.edit", "space.export"],
];

describe.each(grants.map((granted) => [granted.join("+") || "nothing", granted] as const))(
  "space grant: %s",
  (_name, granted) => {
    it.each([
      { published: true, inView: [], inEdit: [] },
      { published: false, inView: [], inEdit: [] },
      { published: true, inView: [true], inEdit: [] },
      { published: true, inView: [false], inEdit: [] },
      { published: true, inView: [true, false], inEdit: [] },
      { published: true, inView: [], inEdit: [true] },
      { published: true, inView: [], inEdit: [false] },
      { published: false, inView: [], inEdit: [false] },
      { published: true, inView: [true, true], inEdit: [true] },
      { published: true, inView: [], inEdit: [], archived: true },
      { published: false, inView: [], inEdit: [], archived: true },
      { published: true, inView: [false], inEdit: [], archived: true },
    ])("%j", async (shape) => {
      const space = await createSpaceRow(sbu.id);
      if (granted.length) await grant(space.id, { type: "user", id: person.id }, ...granted);
      const page = await makePage(author, space.id, { published: shape.published });
      for (const [index, member] of shape.inView.entries()) {
        await restrict(page, "view", member ? [{ userId: person.id }] : [], index ? "kept" : "own");
      }
      for (const member of shape.inEdit) {
        await restrict(page, "edit", member ? [{ userId: person.id }] : []);
      }
      if (shape.archived) {
        await getDatabase().update(spaces).set({ status: "archived" }).where(eq(spaces.id, space.id));
      }
      expect(await check(person.id, page.id)).toEqual(expected({ granted, ...shape }));
    });
  },
);

describe("inheritance", () => {
  it("passes view restrictions down to any depth, and edit restrictions nowhere", async () => {
    const space = await createSpaceRow(sbu.id);
    await grant(space.id, { type: "user", id: person.id }, "space.edit");
    const top = await makePage(author, space.id);
    const middle = await makePage(author, space.id, { parentId: top.id });
    const bottom = await makePage(author, space.id, { parentId: middle.id });
    await restrict(top, "edit", []);
    expect((await check(person.id, top.id)).has("page.edit")).toBe(false);
    expect((await check(person.id, bottom.id)).has("page.edit")).toBe(true);
    await restrict(top, "view", []);
    for (const page of [top, middle, bottom]) {
      expect(await check(person.id, page.id)).toEqual(new Set());
    }
  });

  it("needs membership of every restriction on the way up", async () => {
    const space = await createSpaceRow(sbu.id);
    await grant(space.id, { type: "user", id: person.id }, "space.view");
    const top = await makePage(author, space.id);
    const below = await makePage(author, space.id, { parentId: top.id });
    await restrict(top, "view", [{ userId: person.id }]);
    await restrict(below, "view", []);
    expect((await check(person.id, top.id)).has("page.view")).toBe(true);
    expect((await check(person.id, below.id)).size).toBe(0);
  });

  it("never gives access beyond the space", async () => {
    const space = await createSpaceRow(sbu.id);
    const page = await makePage(author, space.id);
    await restrict(page, "view", [{ userId: person.id }]);
    await restrict(page, "edit", [{ userId: person.id }]);
    expect(await check(person.id, page.id)).toEqual(new Set());
  });

  it("applies to space admins and the page's owner too", async () => {
    const space = await createSpaceRow(sbu.id);
    const page = await makePage(author, space.id);
    await restrict(page, "view", []);
    expect(await check(author.userId, page.id)).toEqual(new Set());
  });

  it("gives nothing for a page in the trash", async () => {
    const space = await createSpaceRow(sbu.id);
    const page = await makePage(author, space.id);
    await getDatabase()
      .update(pages)
      .set({ trashedAt: new Date(), trashedByUserId: author.userId })
      .where(eq(pages.id, page.id));
    expect(await check(author.userId, page.id)).toEqual(new Set());
  });

  it("counts groups, and an SBU's group only for its members", async () => {
    const space = await createSpaceRow(sbu.id);
    await grant(space.id, { type: "user", id: person.id }, "space.view");
    const viaOrganization = await makePage(author, space.id);
    const viaSbu = await makePage(author, space.id);
    await restrict(viaOrganization, "view", [{ groupId: (await createGroupRow(null, [person])).id }]);
    await restrict(viaSbu, "view", [{ groupId: (await createGroupRow(sbu.id, [person])).id }]);
    expect((await check(person.id, viaOrganization.id)).has("page.view")).toBe(true);
    expect((await check(person.id, viaSbu.id)).has("page.view")).toBe(false);
  });
});

it("lists always equal single checks", async () => {
  const people = await Promise.all(Array.from({ length: 4 }, () => createUser()));
  const groups = [await createGroupRow(null, [people[0], people[1]])];
  let seed = 7;
  const next = (limit: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % limit;
  const pageIds: string[] = [];
  for (let s = 0; s < 2; s += 1) {
    const space = await createSpaceRow(sbu.id);
    for (const user of people) {
      if (next(4)) await grant(space.id, { type: "user", id: user.id }, GRANTABLE_PERMISSIONS[next(6)]);
    }
    const made: Awaited<ReturnType<typeof makePage>>[] = [];
    for (let i = 0; i < 12; i += 1) {
      const parentId = made.length && next(3) ? made[next(made.length)].id : undefined;
      const page = await makePage(author, space.id, { parentId, published: next(4) > 0 });
      made.push(page);
    }
    // Afterwards, so the author can create everything first.
    for (const page of made) {
      for (const kind of ["view", "edit"] as const) {
        if (next(3) !== 0) continue;
        const members = people.filter(() => next(2)).map((user) => ({ userId: user.id }));
        await restrict(page, kind, next(2) ? members : [...members, { groupId: groups[0].id }]);
      }
      pageIds.push(page.id);
    }
  }

  for (const user of people) {
    for (const permission of ALL) {
      const listed = new Set(
        (
          await getDatabase()
            .select({ id: pages.id })
            .from(pages)
            .where(pageFilter(user.id, permission))
        ).map(({ id }) => id),
      );
      for (const id of pageIds) {
        expect(listed.has(id), `${permission} ${id}`).toBe(
          (await check(user.id, id)).has(permission),
        );
      }
    }
  }
}, 60_000);
