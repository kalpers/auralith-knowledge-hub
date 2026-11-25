import { and, asc, eq, isNull, or, sql, type SQL } from "drizzle-orm";

import type { Database } from "@/db";
import { groups, sbuMemberships, sbus, spaceGrants, spaces, users } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import { updateVersioned } from "@/infrastructure/transactions/update-versioned";
import { withTransaction, type Transaction } from "@/infrastructure/transactions/with-transaction";
import { writeAuditEvent } from "@/modules/auditing/write-audit-event";
import { requireUser, type Actor } from "@/modules/permissions/authorize";
import { getSbuPermissions, requireSbuPermission } from "@/modules/permissions/sbu-access";
import { requireSpacePermission, spaceFilter } from "@/modules/permissions/space-access";
import {
  GRANTABLE_PERMISSIONS,
  mayHold,
  type GrantablePermission,
  type SpacePrincipal,
} from "@/modules/permissions/space-permissions";

type SpaceRow = typeof spaces.$inferSelect;

/** A personal space is named after its owner, so the name changes with theirs. */
const displayName = sql<string>`coalesce(${spaces.name}, ${users.name} || ' (personal space)')`;

const summary = {
  id: spaces.id,
  type: spaces.type,
  name: displayName,
  sbuId: spaces.sbuId,
  sbuName: sbus.name,
  ownerUserId: spaces.ownerUserId,
  status: spaces.status,
  everyone: sql<boolean>`exists (select 1 from ${spaceGrants} g where g.space_id = ${spaces.id} and g.everyone)`,
};

/** Every space the actor can view. */
export async function listSpaces(
  database: Database,
  actor: Actor | null,
  options: { sbuId?: string } = {},
) {
  return withTransaction(database, async (tx) => {
    const user = await requireUser(tx, actor);
    return tx
      .select(summary)
      .from(spaces)
      .leftJoin(sbus, eq(sbus.id, spaces.sbuId))
      .leftJoin(users, eq(users.id, spaces.ownerUserId))
      .where(
        and(
          spaceFilter(user.id, "space.view"),
          options.sbuId ? eq(spaces.sbuId, options.sbuId) : undefined,
        ),
      )
      .orderBy(asc(sql`lower(${displayName})`), asc(spaces.id));
  });
}

export async function getSpace(database: Database, actor: Actor | null, spaceId: string) {
  return withTransaction(database, async (tx) => {
    const { user, space, permissions } = await requireSpacePermission(
      tx,
      actor,
      spaceId,
      "space.view",
    );
    const [row] = await tx
      .select({ ...summary, description: spaces.description, version: spaces.version })
      .from(spaces)
      .leftJoin(sbus, eq(sbus.id, spaces.sbuId))
      .leftJoin(users, eq(users.id, spaces.ownerUserId))
      .where(eq(spaces.id, space.id));
    const sbuPermissions = space.sbuId ? await getSbuPermissions(tx, user, space.sbuId) : undefined;
    return {
      ...row,
      permissions: [...permissions],
      mayRename: Boolean(sbuPermissions?.has("sbu.create-space")) && space.status === "active",
    };
  });
}

async function assertNameFree(
  tx: Transaction,
  sbuId: string,
  name: string,
  exceptSpaceId?: string,
): Promise<void> {
  const [taken] = await tx
    .select({ id: spaces.id })
    .from(spaces)
    .where(and(eq(spaces.sbuId, sbuId), sql`lower(${spaces.name}) = lower(${name})`));
  if (taken && taken.id !== exceptSpaceId) throw new AppError("conflict");
}

/** Only SBU admins create SBU spaces (1.1). Members start with view, comment and edit (10.3). */
export async function createSpace(
  database: Database,
  actor: Actor | null,
  input: { sbuId: string; name: string; description: string },
): Promise<string> {
  return withTransaction(database, async (tx) => {
    const { sbu } = await requireSbuPermission(tx, actor, input.sbuId, "sbu.create-space", {
      lock: true,
    });
    await assertNameFree(tx, sbu.id, input.name);
    const [space] = await tx
      .insert(spaces)
      .values({
        organizationId: sbu.organizationId,
        type: "sbu",
        sbuId: sbu.id,
        name: input.name,
        description: input.description,
      })
      .returning();
    await tx.insert(spaceGrants).values(
      (["space.view", "space.comment", "space.edit"] as const).map((permission) => ({
        organizationId: sbu.organizationId,
        spaceId: space.id,
        sbuId: sbu.id,
        permission,
      })),
    );
    await writeAuditEvent(tx, {
      organizationId: sbu.organizationId,
      event: "spaces.created",
      actor: { type: "user", userId: actor!.userId },
      target: { type: "space", id: space.id },
      sbuId: sbu.id,
      details: { type: "sbu" },
      requestId: actor!.requestId,
    });
    return space.id;
  });
}

/**
 * Renaming needs the SBU's permission to create spaces. Someone who administers only this space
 * could otherwise learn that a hidden space has the name.
 */
export async function updateSpace(
  database: Database,
  actor: Actor | null,
  input: { spaceId: string; name?: string; description: string; expectedVersion: number },
): Promise<void> {
  await withTransaction(database, async (tx) => {
    const { user, space } = await requireSpacePermission(
      tx,
      actor,
      input.spaceId,
      "space.administer",
      { lock: true },
    );
    const renamed = input.name !== undefined && input.name !== space.name;
    if (renamed) {
      const permissions = space.sbuId && (await getSbuPermissions(tx, user, space.sbuId));
      if (!space.sbuId || !permissions || !permissions.has("sbu.create-space")) {
        throw new AppError("forbidden");
      }
      // Creating and renaming in one SBU take turns.
      await tx
        .select({ id: sbus.id })
        .from(sbus)
        .where(eq(sbus.id, space.sbuId))
        .for("no key update");
      await assertNameFree(tx, space.sbuId, input.name!, space.id);
    }
    await updateVersioned(
      tx,
      spaces,
      { id: space.id, expectedVersion: input.expectedVersion },
      { description: input.description, ...(renamed ? { name: input.name } : {}) },
    );
    await writeAuditEvent(tx, {
      organizationId: space.organizationId,
      event: "spaces.updated",
      actor: { type: "user", userId: user.id },
      target: { type: "space", id: space.id },
      sbuId: space.sbuId,
      details: {},
      requestId: actor!.requestId,
    });
  });
}

export type AccessEntry = {
  principal: SpacePrincipal;
  name: string;
  permissions: GrantablePermission[];
};

/** For people who administer the space, including an archived one. */
export async function getSpaceAccess(database: Database, actor: Actor | null, spaceId: string) {
  return withTransaction(database, async (tx) => {
    const { space } = await requireSpacePermission(tx, actor, spaceId, "space.remove-access");
    const rows = await tx
      .select({
        userId: spaceGrants.userId,
        groupId: spaceGrants.groupId,
        sbuId: spaceGrants.sbuId,
        name: sql<string>`coalesce(${users.name}, ${groups.name}, ${sbus.name}, 'Everyone')`,
        permission: spaceGrants.permission,
      })
      .from(spaceGrants)
      .leftJoin(users, eq(users.id, spaceGrants.userId))
      .leftJoin(groups, eq(groups.id, spaceGrants.groupId))
      .leftJoin(sbus, eq(sbus.id, spaceGrants.sbuId))
      .where(eq(spaceGrants.spaceId, space.id));

    const entries = new Map<string, AccessEntry>();
    for (const row of rows) {
      const principal: SpacePrincipal = row.userId
        ? { type: "user", id: row.userId }
        : row.groupId
          ? { type: "group", id: row.groupId }
          : row.sbuId
            ? { type: "sbu", id: row.sbuId }
            : { type: "everyone" };
      const key = JSON.stringify(principal);
      const entry = entries.get(key) ?? { principal, name: row.name, permissions: [] };
      entry.permissions.push(row.permission);
      entries.set(key, entry);
    }
    for (const entry of entries.values()) {
      entry.permissions.sort(
        (a, b) => GRANTABLE_PERMISSIONS.indexOf(a) - GRANTABLE_PERMISSIONS.indexOf(b),
      );
    }

    const availableGroups = await tx
      .select({ id: groups.id, name: groups.name })
      .from(groups)
      .where(
        and(
          eq(groups.organizationId, space.organizationId),
          space.sbuId
            ? or(isNull(groups.sbuId), eq(groups.sbuId, space.sbuId))
            : isNull(groups.sbuId),
        ),
      )
      .orderBy(asc(sql`lower(${groups.name})`));
    const availableSbus = await tx
      .select({ id: sbus.id, name: sbus.name })
      .from(sbus)
      .where(eq(sbus.organizationId, space.organizationId))
      .orderBy(asc(sql`lower(${sbus.name})`));

    return {
      version: space.version,
      entries: [...entries.values()].sort((a, b) => a.name.localeCompare(b.name)),
      availableGroups,
      availableSbus,
    };
  });
}

function principalWhere(principal: SpacePrincipal): SQL {
  switch (principal.type) {
    case "user":
      return eq(spaceGrants.userId, principal.id);
    case "group":
      return eq(spaceGrants.groupId, principal.id);
    case "sbu":
      return eq(spaceGrants.sbuId, principal.id);
    case "everyone":
      return eq(spaceGrants.everyone, true);
  }
}

/** Checks the principal exists and may be given access. A wrong one is not found. */
async function assertPrincipal(
  tx: Transaction,
  space: SpaceRow,
  principal: SpacePrincipal,
): Promise<void> {
  if (principal.type === "everyone") return;
  let found = false;
  if (principal.type === "user") {
    const [user] = await tx
      .select({ status: users.status, organizationId: users.organizationId })
      .from(users)
      .where(eq(users.id, principal.id))
      .for("share");
    found = user?.status === "active" && user.organizationId === space.organizationId;
  } else if (principal.type === "group") {
    // Waits for a deletion in progress.
    const [group] = await tx
      .select({ sbuId: groups.sbuId, organizationId: groups.organizationId })
      .from(groups)
      .where(eq(groups.id, principal.id))
      .for("share");
    found =
      group?.organizationId === space.organizationId &&
      (group.sbuId === null || group.sbuId === space.sbuId);
  } else {
    const [sbu] = await tx
      .select({ organizationId: sbus.organizationId })
      .from(sbus)
      .where(eq(sbus.id, principal.id));
    found = sbu?.organizationId === space.organizationId;
  }
  if (!found) throw new AppError("not_found");
}

/** Replaces what a principal holds on a space. An empty list removes their access. */
export async function setSpaceAccess(
  database: Database,
  actor: Actor | null,
  input: {
    spaceId: string;
    principal: SpacePrincipal;
    permissions: GrantablePermission[];
    expectedVersion: number;
  },
): Promise<void> {
  await withTransaction(database, async (tx) => {
    const after = new Set(input.permissions);
    const { user, space } = await requireSpacePermission(
      tx,
      actor,
      input.spaceId,
      after.size === 0 ? "space.remove-access" : "space.administer",
      { lock: true },
    );
    const { principal } = input;
    if (!mayHold(space, principal, after)) throw new AppError("validation_failed");
    if (after.size > 0) await assertPrincipal(tx, space, principal);

    const before = await tx
      .delete(spaceGrants)
      .where(and(eq(spaceGrants.spaceId, space.id), principalWhere(principal)))
      .returning({ permission: spaceGrants.permission });
    if (before.length === 0 && after.size === 0) throw new AppError("not_found");
    if (after.size > 0) {
      await tx.insert(spaceGrants).values(
        [...after].map((permission) => ({
          organizationId: space.organizationId,
          spaceId: space.id,
          userId: principal.type === "user" ? principal.id : null,
          groupId: principal.type === "group" ? principal.id : null,
          sbuId: principal.type === "sbu" ? principal.id : null,
          everyone: principal.type === "everyone",
          permission,
        })),
      );
    }
    await updateVersioned(tx, spaces, { id: space.id, expectedVersion: input.expectedVersion }, {});
    await writeAuditEvent(tx, {
      organizationId: space.organizationId,
      event: "spaces.access-changed",
      actor: { type: "user", userId: user.id },
      target: { type: "space", id: space.id },
      sbuId: space.sbuId,
      details: {
        principalType: principal.type,
        principalId: principal.type === "everyone" ? null : principal.id,
        before: before.map((row) => row.permission).sort(),
        after: [...after].sort(),
      },
      requestId: actor!.requestId,
    });
  });
}

/**
 * Active people by name or email, for those who administer an SBU, a group or a space. Everyone with
 * a personal space administers one.
 */
export async function searchPeople(database: Database, actor: Actor | null, query: string) {
  return withTransaction(database, async (tx) => {
    const user = await requireUser(tx, actor);
    const [administers] = await tx
      .select({ id: spaces.id })
      .from(spaces)
      .where(spaceFilter(user.id, "space.administer"))
      .limit(1);
    const [sbuAdmin] = await tx
      .select({ id: sbuMemberships.id })
      .from(sbuMemberships)
      .where(and(eq(sbuMemberships.userId, user.id), eq(sbuMemberships.role, "admin")))
      .limit(1);
    const manages =
      user.permissions.has("groups.manage") || user.permissions.has("sbus.manage");
    if (!administers && !sbuAdmin && !manages) throw new AppError("forbidden");

    const text = query.trim();
    if ([...text].length < 2) return [];
    const pattern = `%${text.toLowerCase().replace(/[\\%_]/g, "\\$&")}%`;
    return tx
      .select({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .where(
        and(
          eq(users.organizationId, user.organizationId),
          eq(users.status, "active"),
          or(sql`lower(${users.name}) like ${pattern}`, sql`${users.email} like ${pattern}`),
        ),
      )
      .orderBy(asc(sql`lower(${users.name})`), asc(users.id))
      .limit(10);
  });
}
