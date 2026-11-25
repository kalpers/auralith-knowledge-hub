import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";

import type { Database } from "@/db";
import {
  groups,
  pageRestrictionMembers,
  pageRestrictions,
  pages,
  spaces,
  users,
} from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import { updateVersioned } from "@/infrastructure/transactions/update-versioned";
import { withTransaction, type Transaction } from "@/infrastructure/transactions/with-transaction";
import { addNotification } from "@/modules/notifications/notification-events";
import { requireUser, type Actor } from "@/modules/permissions/authorize";
import {
  getPagePermissions,
  lockSpaceOfPage,
  pageFilter,
  requirePagePermission,
} from "@/modules/permissions/page-access";
import { getSpacePermissions, requireSpacePermission } from "@/modules/permissions/space-access";

import { auditPage } from "./page-audit";
import { deleteRestrictions } from "./restriction-sets";

type Kind = "view" | "edit";
export type RestrictionInput = { userIds: string[]; groupIds: string[] };

/** The page's own and kept restrictions, for people who can edit it. */
export async function getRestrictions(database: Database, actor: Actor | null, pageId: string) {
  return withTransaction(database, async (tx) => {
    const { page } = await requirePagePermission(tx, actor, pageId, "page.edit");
    const rows = await tx
      .select({
        id: pageRestrictions.id,
        kind: pageRestrictions.kind,
        source: pageRestrictions.source,
        userId: pageRestrictionMembers.userId,
        groupId: pageRestrictionMembers.groupId,
        name: sql<string | null>`coalesce(${users.name}, ${groups.name})`,
      })
      .from(pageRestrictions)
      .leftJoin(
        pageRestrictionMembers,
        eq(pageRestrictionMembers.restrictionId, pageRestrictions.id),
      )
      .leftJoin(users, eq(users.id, pageRestrictionMembers.userId))
      .leftJoin(groups, eq(groups.id, pageRestrictionMembers.groupId))
      .where(eq(pageRestrictions.pageId, page.id))
      .orderBy(asc(pageRestrictions.createdAt), asc(pageRestrictions.id));

    const restrictions = new Map<
      string,
      {
        id: string;
        kind: Kind;
        source: "own" | "kept";
        members: { userId: string | null; groupId: string | null; name: string }[];
      }
    >();
    for (const row of rows) {
      const restriction = restrictions.get(row.id) ?? {
        id: row.id,
        kind: row.kind,
        source: row.source,
        members: [],
      };
      if (row.name !== null) {
        restriction.members.push({ userId: row.userId, groupId: row.groupId, name: row.name });
      }
      restrictions.set(row.id, restriction);
    }

    const [space] = await tx.select().from(spaces).where(eq(spaces.id, page.spaceId));
    const availableGroups = await tx
      .select({ id: groups.id, name: groups.name })
      .from(groups)
      .where(
        and(
          eq(groups.organizationId, page.organizationId),
          space.sbuId
            ? or(isNull(groups.sbuId), eq(groups.sbuId, space.sbuId))
            : isNull(groups.sbuId),
        ),
      )
      .orderBy(asc(sql`lower(${groups.name})`));
    return {
      title: page.title,
      spaceId: page.spaceId,
      slug: page.slug,
      version: page.version,
      restrictions: [...restrictions.values()],
      availableGroups,
    };
  });
}

async function assertMembers(
  tx: Transaction,
  page: { organizationId: string; spaceId: string },
  input: RestrictionInput,
): Promise<void> {
  const [space] = await tx
    .select({ sbuId: spaces.sbuId })
    .from(spaces)
    .where(eq(spaces.id, page.spaceId));
  const foundUsers = input.userIds.length
    ? await tx
        .select({ id: users.id })
        .from(users)
        .where(
          and(
            inArray(users.id, input.userIds),
            eq(users.organizationId, page.organizationId),
            eq(users.status, "active"),
          ),
        )
        .for("share")
    : [];
  const foundGroups = input.groupIds.length
    ? await tx
        .select({ id: groups.id })
        .from(groups)
        .where(
          and(
            inArray(groups.id, input.groupIds),
            eq(groups.organizationId, page.organizationId),
            space.sbuId
              ? or(isNull(groups.sbuId), eq(groups.sbuId, space.sbuId))
              : isNull(groups.sbuId),
          ),
        )
        .for("share")
    : [];
  if (foundUsers.length !== input.userIds.length || foundGroups.length !== input.groupIds.length) {
    throw new AppError("not_found");
  }
}

/** Sets the page's own restriction. The person setting it must stay able to view and edit (10.5). */
export async function setRestriction(
  database: Database,
  actor: Actor | null,
  input: { pageId: string; kind: Kind; members: RestrictionInput; expectedVersion: number },
): Promise<void> {
  await withTransaction(database, async (tx) => {
    const members = {
      userIds: [...new Set(input.members.userIds)],
      groupIds: [...new Set(input.members.groupIds)],
    };
    if (members.userIds.length + members.groupIds.length === 0) {
      throw new AppError("validation_failed");
    }
    const { user, page } = await requirePagePermission(tx, actor, input.pageId, "page.edit", {
      lock: "space",
    });
    await updateVersioned(tx, pages, { id: page.id, expectedVersion: input.expectedVersion }, {});

    const [own] = await tx
      .select({ id: pageRestrictions.id })
      .from(pageRestrictions)
      .where(
        and(
          eq(pageRestrictions.pageId, page.id),
          eq(pageRestrictions.kind, input.kind),
          eq(pageRestrictions.source, "own"),
        ),
      );
    // People already in the restriction may stay, even if they have since left.
    const present = own
      ? await tx
          .select()
          .from(pageRestrictionMembers)
          .where(eq(pageRestrictionMembers.restrictionId, own.id))
      : [];
    await assertMembers(tx, page, {
      userIds: members.userIds.filter((id) => !present.some((row) => row.userId === id)),
      groupIds: members.groupIds.filter((id) => !present.some((row) => row.groupId === id)),
    });
    if (own) await deleteRestrictions(tx, [own.id]);
    const [created] = await tx
      .insert(pageRestrictions)
      .values({
        organizationId: page.organizationId,
        pageId: page.id,
        kind: input.kind,
        source: "own",
        setByUserId: user.id,
      })
      .returning({ id: pageRestrictions.id });
    await tx.insert(pageRestrictionMembers).values([
      ...members.userIds.map((userId) => ({ userId, groupId: null })),
      ...members.groupIds.map((groupId) => ({ userId: null, groupId })),
    ].map((member) => ({
      organizationId: page.organizationId,
      restrictionId: created.id,
      ...member,
    })));

    if (!(await getPagePermissions(tx, user.id, page.id)).has("page.edit")) {
      throw new AppError("validation_failed");
    }
    await auditPage(tx, actor!, page, "pages.restriction-set", { kind: input.kind, ...members });
  });
}

/**
 * Removes one restriction. People who can edit the page may, and so may space admins who can't open
 * it, which tells the page's owner (10.6).
 */
export async function removeRestriction(
  database: Database,
  actor: Actor | null,
  input: { restrictionId: string; emailEnabled: boolean },
): Promise<void> {
  await withTransaction(database, async (tx) => {
    const user = await requireUser(tx, actor);
    const load = async () =>
      (
        await tx
          .select({ restriction: pageRestrictions, page: pages })
          .from(pageRestrictions)
          .innerJoin(pages, eq(pages.id, pageRestrictions.pageId))
          .where(
            and(
              eq(pageRestrictions.id, input.restrictionId),
              eq(pages.organizationId, user.organizationId),
              isNull(pages.trashedAt),
            ),
          )
      )[0];
    const first = await load();
    if (!first) throw new AppError("not_found");
    await lockSpaceOfPage(tx, first.page.id);
    const found = await load();
    if (!found) throw new AppError("not_found");
    const { restriction, page } = found;

    const mayEdit = (await getPagePermissions(tx, user.id, page.id)).has("page.edit");
    if (!mayEdit) {
      const space = await getSpacePermissions(tx, user.id, page.spaceId);
      if (!space.has("space.administer")) throw new AppError("not_found");
    }
    await deleteRestrictions(tx, [restriction.id]);
    await tx
      .update(pages)
      .set({ version: sql`${pages.version} + 1` })
      .where(eq(pages.id, page.id));
    await auditPage(tx, actor!, page, "pages.restriction-removed", {
      kind: restriction.kind,
      source: restriction.source,
      byAdministrator: !mayEdit,
    });
    if (!mayEdit && page.ownerUserId !== user.id) {
      const [owner] = await tx.select().from(users).where(eq(users.id, page.ownerUserId));
      if (owner.status === "active") {
        await addNotification(
          tx,
          {
            organizationId: page.organizationId,
            userId: owner.id,
            kind: "restriction_removed",
            pageId: page.id,
            actorUserId: user.id,
          },
          input.emailEnabled,
        );
      }
    }
  });
}

/** Restrictions on pages a space admin can't edit. The title only of pages they can view. */
export async function listHiddenRestrictions(
  database: Database,
  actor: Actor | null,
  spaceId: string,
) {
  return withTransaction(database, async (tx) => {
    const { user } = await requireSpacePermission(tx, actor, spaceId, "space.administer");
    return tx
      .select({
        id: pageRestrictions.id,
        kind: pageRestrictions.kind,
        createdAt: pageRestrictions.createdAt,
        setBy: users.name,
        title: sql<string | null>`case when ${pageFilter(user.id, "page.view", spaceId)} then ${pages.title} end`,
      })
      .from(pageRestrictions)
      .innerJoin(pages, eq(pages.id, pageRestrictions.pageId))
      .innerJoin(users, eq(users.id, pageRestrictions.setByUserId))
      .where(
        and(
          eq(pages.spaceId, spaceId),
          isNull(pages.trashedAt),
          sql`not ${pageFilter(user.id, "page.edit", spaceId)}`,
        ),
      )
      .orderBy(asc(pageRestrictions.createdAt), asc(pageRestrictions.id));
  });
}
