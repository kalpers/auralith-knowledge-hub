import { and, asc, eq, inArray, isNull, ne, or, sql, type SQL } from "drizzle-orm";

import type { Database } from "@/db";
import { groupMemberships, groups, sbuMemberships, spaces, users } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import { runIdempotent } from "@/infrastructure/idempotency/run-idempotent";
import { withTransaction, type Transaction } from "@/infrastructure/transactions/with-transaction";
import { pagePath } from "@/modules/pages/page-path";
import { loadViewSets } from "@/modules/pages/restriction-sets";
import { ancestorIds } from "@/modules/pages/tree";
import type { Actor, AuthorizedUser } from "@/modules/permissions/authorize";
import { getPagePermissions, requirePagePermission } from "@/modules/permissions/page-access";
import { inGroup } from "@/modules/permissions/space-access";

import { addNotification } from "./notification-events";

const FOUND = 10;
export const MAX_SHARED_WITH = 20;

/** Organization groups, and those of SBUs the person belongs to (D17). */
function choosableGroups(user: AuthorizedUser): SQL {
  return and(
    eq(groups.organizationId, user.organizationId),
    or(
      isNull(groups.sbuId),
      sql`exists (select 1 from ${sbuMemberships} where ${sbuMemberships.sbuId} = ${groups.sbuId} and ${sbuMemberships.userId} = ${user.id})`,
    ),
  )!;
}

const choosablePeople = (user: AuthorizedUser) =>
  and(
    eq(users.organizationId, user.organizationId),
    eq(users.status, "active"),
    ne(users.id, user.id),
  )!;

/** People and groups to share a page with, whether or not they can view it. No email addresses. */
export async function findShareTargets(
  database: Database,
  actor: Actor | null,
  input: { pageId: string; query: string },
): Promise<{ people: { id: string; name: string }[]; groups: { id: string; name: string }[] }> {
  return withTransaction(database, async (tx) => {
    const { user } = await requirePagePermission(tx, actor, input.pageId, "page.view");
    const text = input.query.trim().toLowerCase();
    if ([...text].length < 2) return { people: [], groups: [] };
    const pattern = `%${text.replace(/[\\%_]/g, "\\$&")}%`;
    return {
      people: await tx
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(and(choosablePeople(user), sql`lower(${users.name}) like ${pattern}`))
        .orderBy(asc(sql`lower(${users.name})`), asc(users.id))
        .limit(FOUND),
      groups: await tx
        .select({ id: groups.id, name: groups.name })
        .from(groups)
        .where(and(choosableGroups(user), sql`lower(${groups.name}) like ${pattern}`))
        .orderBy(asc(sql`lower(${groups.name})`), asc(groups.id))
        .limit(FOUND),
    };
  });
}

/** For the share screen: the link, and where a personal space's owner can give access (D18). */
export async function getShareOptions(database: Database, actor: Actor | null, pageId: string) {
  return withTransaction(database, async (tx) => {
    const { user, page, permissions } = await requirePagePermission(
      tx,
      actor,
      pageId,
      "page.view",
    );
    const [space] = await tx.select().from(spaces).where(eq(spaces.id, page.spaceId));
    const owns = space.ownerUserId === user.id;
    const restricted =
      owns &&
      permissions.has("page.edit") &&
      (await loadViewSets(tx, [page.id, ...(await ancestorIds(tx, page.id))])).length > 0;
    return {
      title: page.title,
      path: pagePath(page),
      accessPath: owns ? `/spaces/${space.id}/settings` : undefined,
      restrictionsPath: restricted ? `${pagePath(page)}/restrictions` : undefined,
    };
  });
}

async function activeMembers(tx: Transaction, user: AuthorizedUser, groupId: string) {
  return tx
    .select({ id: users.id })
    .from(groupMemberships)
    .innerJoin(users, eq(users.id, groupMemberships.userId))
    .where(
      and(
        eq(groupMemberships.groupId, groupId),
        choosablePeople(user),
        inGroup(sql`${groupId}::uuid`, sql`${users.id}`),
      ),
    );
}

/** Who the choice reaches, split by whether they can view the page. Only for the sharer's answer. */
async function resolve(
  tx: Transaction,
  user: AuthorizedUser,
  pageId: string,
  input: { userIds: string[]; groupIds: string[] },
) {
  const people = input.userIds.length
    ? await tx
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(and(choosablePeople(user), inArray(users.id, input.userIds)))
        .orderBy(asc(sql`lower(${users.name})`), asc(users.id))
    : [];
  const chosen = input.groupIds.length
    ? await tx
        .select({ id: groups.id, name: groups.name })
        .from(groups)
        .where(and(choosableGroups(user), inArray(groups.id, input.groupIds)))
        .orderBy(asc(sql`lower(${groups.name})`), asc(groups.id))
    : [];
  if (people.length !== input.userIds.length || chosen.length !== input.groupIds.length) {
    throw new AppError("not_found");
  }
  const checked = new Map<string, boolean>();
  const mayView = async (userId: string) => {
    let allowed = checked.get(userId);
    if (allowed === undefined) {
      allowed = (await getPagePermissions(tx, userId, pageId)).has("page.view");
      checked.set(userId, allowed);
    }
    return allowed;
  };

  const recipients = new Set<string>();
  const withoutAccess: { id: string; name: string }[] = [];
  for (const person of people) {
    if (await mayView(person.id)) recipients.add(person.id);
    else withoutAccess.push(person);
  }
  // No names or numbers: readers can't see who is in a group (C2).
  const partlyWithoutAccess: string[] = [];
  for (const group of chosen) {
    let all = true;
    for (const member of await activeMembers(tx, user, group.id)) {
      if (await mayView(member.id)) recipients.add(member.id);
      else all = false;
    }
    if (!all) partlyWithoutAccess.push(group.name);
  }
  return { recipients: [...recipients], withoutAccess, partlyWithoutAccess };
}

/** Sends a link to those who can view the page. It gives no access (9.1). */
export async function sharePage(
  database: Database,
  actor: Actor | null,
  input: {
    pageId: string;
    userIds: string[];
    groupIds: string[];
    note: string | null;
    key: string;
    emailEnabled: boolean;
  },
): Promise<{ withoutAccess: { id: string; name: string }[]; partlyWithoutAccess: string[] }> {
  return withTransaction(database, async (tx) => {
    const authorize = () =>
      requirePagePermission(tx, actor, input.pageId, "page.view", { lock: "page" });
    const { user, page } = await authorize();
    const userIds = [...new Set(input.userIds)].sort();
    const groupIds = [...new Set(input.groupIds)].sort();
    const total = userIds.length + groupIds.length;
    if (total === 0 || total > MAX_SHARED_WITH) throw new AppError("validation_failed");

    const { recipients, ...answer } = await resolve(tx, user, page.id, { userIds, groupIds });
    await runIdempotent(tx, {
      organizationId: user.organizationId,
      actorUserId: user.id,
      operation: "notifications.share",
      key: input.key,
      input: { pageId: page.id, userIds, groupIds, note: input.note },
      authorize: async () => void (await authorize()),
      execute: async () => {
        for (const userId of recipients) {
          await addNotification(
            tx,
            {
              organizationId: page.organizationId,
              userId,
              kind: "share",
              pageId: page.id,
              actorUserId: user.id,
              note: input.note,
            },
            input.emailEnabled,
          );
        }
        return { pageId: page.id };
      },
    });
    return answer;
  });
}
