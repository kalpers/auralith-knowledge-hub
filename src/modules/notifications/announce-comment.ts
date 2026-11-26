import { and, asc, eq, lt, ne, sql } from "drizzle-orm";

import { comments, commentThreads, pages, users, watches } from "@/db/schema";
import type { Transaction } from "@/infrastructure/transactions/with-transaction";
import { mayReadThread } from "@/modules/comments/visible";
import { getPagePermissions } from "@/modules/permissions/page-access";

import { addNotification } from "./notification-events";
import type { NotificationKind } from "./notification-kinds";

type Event = { id: string; commentId: string; mentioned: string[]; edited: boolean };

/** Everyone who could be told, with the most specific reason (D11). Access isn't checked yet. */
async function reasons(
  tx: Transaction,
  page: { id: string; spaceId: string },
  comment: typeof comments.$inferSelect,
  event: Event,
): Promise<Map<string, NotificationKind>> {
  const found = new Map<string, NotificationKind>();
  if (!event.edited) {
    // A watcher who muted the page hears only what names them (Phase 9 D14).
    const watching = await tx
      .select({ userId: watches.userId, state: watches.state })
      .from(watches)
      .where(sql`${watches.pageId} = ${page.id} or ${watches.spaceId} = ${page.spaceId}`);
    for (const watch of watching) found.set(watch.userId, "comment");
    for (const watch of watching) if (watch.state === "muted") found.delete(watch.userId);
  }
  for (const userId of event.mentioned) found.set(userId, "mention");
  if (!event.edited) {
    const earlier = await tx
      .selectDistinct({ userId: comments.authorUserId })
      .from(comments)
      .where(
        and(
          eq(comments.threadId, comment.threadId),
          ne(comments.id, comment.id),
          lt(comments.createdAt, comment.createdAt),
        ),
      )
      .orderBy(asc(comments.authorUserId));
    for (const { userId } of earlier) found.set(userId, "reply");
  }
  found.delete(comment.authorUserId);
  return found;
}

/** Adds notices about a comment for those who may read it then. A repeat adds nothing. */
export async function announceCommentEvent(
  tx: Transaction,
  event: Event,
  emailEnabled: boolean,
): Promise<void> {
  const [comment] = await tx.select().from(comments).where(eq(comments.id, event.commentId));
  if (!comment || comment.deletedAt) return;
  const [thread] = await tx
    .select()
    .from(commentThreads)
    .where(eq(commentThreads.id, comment.threadId));
  const [page] = await tx.select().from(pages).where(eq(pages.id, comment.pageId));
  if (!page || page.trashedAt) return;

  const told: [string, NotificationKind][] = [];
  for (const [userId, kind] of await reasons(tx, page, comment, event)) {
    if (mayReadThread(thread, await getPagePermissions(tx, userId, page.id))) told.push([userId, kind]);
  }
  if (told.length === 0) return;

  // The page can't be purged meanwhile.
  const [still] = await tx
    .select({ id: pages.id })
    .from(pages)
    .where(eq(pages.id, page.id))
    .for("no key update");
  if (!still) return;
  for (const [userId, kind] of told) {
    // Anonymizing deletes notices, so it must come before or after.
    const [person] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, userId), eq(users.status, "active")))
      .for("share");
    if (!person) continue;
    await addNotification(
      tx,
      {
        organizationId: page.organizationId,
        userId,
        kind,
        pageId: page.id,
        actorUserId: comment.authorUserId,
        commentId: comment.id,
        sourceEventId: event.id,
      },
      emailEnabled,
    );
  }
}
