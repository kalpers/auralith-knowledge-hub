import { and, eq, isNull, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import { accessRequests, comments, notifications, pages, spaces, users } from "@/db/schema";
import type { Transaction } from "@/infrastructure/transactions/with-transaction";
import { commentText, readCommentBody } from "@/modules/comments/comment-content";
import { pageAccess } from "@/modules/permissions/page-access";
import { spaceAccess } from "@/modules/permissions/space-access";
import { pagePath } from "@/modules/pages/page-path";

const spaceOwner = alias(users, "space_owner");
const requester = alias(users, "requester");

/** Queries with this join pages, and give the same answer as the page engine. */
function canView(userId: string, spaceIds: string[], permission = "page.view"): SQL {
  const inSpaces = sql`any(${sql.param(`{${spaceIds.join(",")}}`)}::uuid[])`;
  return sql`${pages.id} in (select a.page_id from ${pageAccess(userId, inSpaces)} a where a.permission = ${permission})`;
}

/** The same rule as `modules/comments/visible.ts`: a comment that is there, in a thread they may read. */
function canReadComment(userId: string, spaceIds: string[]): SQL {
  return sql`(${notifications.commentId} is null or exists (
    select 1 from comments c join comment_threads t on t.id = c.thread_id
    where c.id = ${notifications.commentId} and c.deleted_at is null and (
      t.kind = 'page' or t.started_on = 'version' or t.marked_version is not null
      or ${canView(userId, spaceIds, "page.edit")}
    )
  ))`;
}

const EXCERPT = 200;

type Scope = { unreadOnly?: boolean; where?: SQL };

const inScope = (userId: string, scope: Scope) =>
  and(
    eq(notifications.userId, userId),
    scope.unreadOnly ? isNull(notifications.readAt) : undefined,
    scope.where,
  )!;

/** The spaces the notices are about, so access is worked out in no others. */
async function spacesOf(tx: Transaction, userId: string, scope: Scope): Promise<string[]> {
  const rows = await tx
    .selectDistinct({ id: pages.spaceId })
    .from(notifications)
    .innerJoin(pages, eq(pages.id, notifications.pageId))
    .where(inScope(userId, scope));
  return rows.map(({ id }) => id);
}

const administers = (userId: string) =>
  sql`(${pages.trashedAt} is null and ${pages.spaceId} in (select a.space_id from ${spaceAccess(userId)} a where a.permission = 'space.administer'))`;

/**
 * The notices a person may see now: about pages they can view, and access requests they can act on
 * (C5). The list, the count, opening and email all use it.
 */
function visible(userId: string, spaceIds: string[], scope: Scope): SQL {
  return and(
    inScope(userId, scope),
    sql`(
      (${canView(userId, spaceIds)} and (${notifications.kind} <> 'access_requested' or ${pages.ownerUserId} = ${userId}))
      or (${notifications.kind} = 'access_requested' and ${administers(userId)})
    )`,
    canReadComment(userId, spaceIds),
  )!;
}

/** The IDs of unread notices the person may see. */
export async function unreadIds(
  tx: Transaction,
  userId: string,
  options: { limit?: number } = {},
): Promise<string[]> {
  const scope = { unreadOnly: true };
  const spaceIds = await spacesOf(tx, userId, scope);
  if (spaceIds.length === 0) return [];
  const query = tx
    .select({ id: notifications.id })
    .from(notifications)
    .innerJoin(pages, eq(pages.id, notifications.pageId))
    .where(visible(userId, spaceIds, scope))
    .$dynamic();
  const rows = await (options.limit ? query.limit(options.limit) : query);
  return rows.map(({ id }) => id);
}

export async function selectVisible(
  tx: Transaction,
  userId: string,
  options: { unreadOnly?: boolean; where?: SQL; limit: number },
) {
  const spaceIds = await spacesOf(tx, userId, options);
  if (spaceIds.length === 0) return [];
  const rows = await tx
    .select({
      id: notifications.id,
      kind: notifications.kind,
      actor: users.name,
      requester: requester.name,
      // Admins are asked about pages they can't view.
      title: sql<string | null>`case when ${canView(userId, spaceIds)} then ${pages.title} end`,
      spaceName: sql<string>`coalesce(${spaces.name}, ${spaceOwner.name} || ' (personal space)')`,
      spaceId: pages.spaceId,
      slug: pages.slug,
      administers: sql<boolean>`${administers(userId)}`,
      firstVersion: notifications.firstVersion,
      lastVersion: notifications.lastVersion,
      note: notifications.note,
      commentId: notifications.commentId,
      commentBody: comments.body,
      commentSchemaVersion: comments.schemaVersion,
      readAt: notifications.readAt,
      updatedAt: notifications.updatedAt,
    })
    .from(notifications)
    .innerJoin(pages, eq(pages.id, notifications.pageId))
    .innerJoin(spaces, eq(spaces.id, pages.spaceId))
    .leftJoin(spaceOwner, eq(spaceOwner.id, spaces.ownerUserId))
    .innerJoin(users, eq(users.id, notifications.actorUserId))
    .leftJoin(accessRequests, eq(accessRequests.id, notifications.accessRequestId))
    .leftJoin(requester, eq(requester.id, accessRequests.requesterUserId))
    .leftJoin(comments, eq(comments.id, notifications.commentId))
    .where(visible(userId, spaceIds, options))
    .orderBy(sql`${notifications.updatedAt} desc`, sql`${notifications.id} desc`)
    .limit(options.limit);
  return rows.map(({ slug, administers: mayAct, commentBody, commentSchemaVersion, ...row }) => ({
    ...row,
    // Shown in the app only, never emailed (D12).
    excerpt:
      commentBody === null || commentSchemaVersion === null
        ? null
        : commentText(readCommentBody(commentBody, commentSchemaVersion), EXCERPT),
    path:
      row.kind === "access_requested" && mayAct
        ? `/spaces/${row.spaceId}/requests`
        : `${pagePath({ spaceId: row.spaceId, slug })}${row.commentId ? `#comment-${row.commentId}` : ""}`,
  }));
}

export type VisibleNotification = Awaited<ReturnType<typeof selectVisible>>[number];
