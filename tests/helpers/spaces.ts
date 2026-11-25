import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";

import { getDatabase } from "../../src/db";
import {
  groupMemberships,
  groups,
  sbuMemberships,
  sbus,
  spaceGrants,
  spaces,
} from "../../src/db/schema";
import { withTransaction } from "../../src/infrastructure/transactions/with-transaction";
import type {
  GrantablePermission,
  SpacePrincipal,
} from "../../src/modules/permissions/space-permissions";
import { ensurePersonalSpace } from "../../src/modules/spaces/personal-spaces";
import { getTestOrganizationId } from "./organization";

type UserRef = { id: string };

export async function createSbuRow(members: UserRef[] = [], admins: UserRef[] = []) {
  const organizationId = await getTestOrganizationId();
  const [sbu] = await getDatabase()
    .insert(sbus)
    .values({ organizationId, name: `SBU ${randomUUID()}` })
    .returning();
  for (const [list, role] of [
    [members, "member"],
    [admins, "admin"],
  ] as const) {
    for (const user of list) {
      await getDatabase()
        .insert(sbuMemberships)
        .values({ organizationId, sbuId: sbu.id, userId: user.id, role });
    }
  }
  return sbu;
}

export async function createGroupRow(sbuId: string | null, members: UserRef[] = []) {
  const organizationId = await getTestOrganizationId();
  const [group] = await getDatabase()
    .insert(groups)
    .values({ organizationId, sbuId, name: `Group ${randomUUID()}` })
    .returning();
  for (const user of members) {
    await getDatabase()
      .insert(groupMemberships)
      .values({ organizationId, groupId: group.id, userId: user.id });
  }
  return group;
}

/** With no grants, unlike a space made by the command. */
export async function createSpaceRow(
  sbuId: string,
  status: "active" | "archived" = "active",
) {
  const organizationId = await getTestOrganizationId();
  const [space] = await getDatabase()
    .insert(spaces)
    .values({ organizationId, type: "sbu", sbuId, name: `Space ${randomUUID()}`, status })
    .returning();
  return space;
}

export async function createPersonalSpaceRow(owner: { id: string; organizationId: string }) {
  await withTransaction(getDatabase(), (tx) =>
    ensurePersonalSpace(tx, owner, { type: "system" }),
  );
  const [space] = await getDatabase()
    .select()
    .from(spaces)
    .where(eq(spaces.ownerUserId, owner.id));
  return space;
}

export async function grant(
  spaceId: string,
  principal: SpacePrincipal,
  ...permissions: GrantablePermission[]
) {
  const organizationId = await getTestOrganizationId();
  for (const permission of permissions) {
    await getDatabase()
      .insert(spaceGrants)
      .values({
        organizationId,
        spaceId,
        userId: principal.type === "user" ? principal.id : null,
        groupId: principal.type === "group" ? principal.id : null,
        sbuId: principal.type === "sbu" ? principal.id : null,
        everyone: principal.type === "everyone",
        permission,
      });
  }
}
