import { and, eq, isNotNull, or, sql, type SQL } from "drizzle-orm";

import { comments, commentThreads } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import type { Transaction } from "@/infrastructure/transactions/with-transaction";
import { requireUser, type Actor } from "@/modules/permissions/authorize";
import {
  requirePagePermission,
  type AuthorizedPage,
  type PagePermission,
} from "@/modules/permissions/page-access";

// The only definition of who may read a comment thread (D3). Lists, counts, notices and email all
// use it. Page access comes first, from the page engine.

export type ThreadRow = typeof commentThreads.$inferSelect;
export type CommentRow = typeof comments.$inferSelect;

/**
 * A page comment, or an inline thread a reader may see: started on a published version, or with a
 * mark that a remaining version holds. Others are on the draft, for people who can edit (6.7).
 */
export const shownToReaders: SQL = or(
  eq(commentThreads.kind, "page"),
  eq(commentThreads.startedOn, "version"),
  isNotNull(commentThreads.markedVersion),
)!;

/** Threads of a page that someone with these permissions may read. */
export function readableThreads(permissions: ReadonlySet<PagePermission>): SQL | undefined {
  if (!permissions.has("page.view")) return sql`false`;
  return permissions.has("page.edit") ? undefined : shownToReaders;
}

export function mayReadThread(
  thread: Pick<ThreadRow, "kind" | "startedOn" | "markedVersion">,
  permissions: ReadonlySet<PagePermission>,
): boolean {
  if (!permissions.has("page.view")) return false;
  if (permissions.has("page.edit")) return true;
  return thread.kind === "page" || thread.startedOn === "version" || thread.markedVersion !== null;
}

export type AuthorizedThread = AuthorizedPage & { thread: ThreadRow };

/**
 * A thread the actor may read, with the page permission they need for the action. A hidden thread
 * answers exactly as a missing one, and a missing page.
 */
export async function requireThread(
  tx: Transaction,
  actor: Actor | null,
  threadId: string,
  permission: PagePermission,
): Promise<AuthorizedThread> {
  // Signed-out people learn nothing else.
  await requireUser(tx, actor);
  const [found] = await tx
    .select({ pageId: commentThreads.pageId })
    .from(commentThreads)
    .where(eq(commentThreads.id, threadId));
  if (!found) throw new AppError("not_found");
  const authorized = await requirePagePermission(tx, actor, found.pageId, "page.view", {
    lock: "page",
  });
  const [thread] = await tx
    .select()
    .from(commentThreads)
    .where(eq(commentThreads.id, threadId))
    .for("update");
  if (!thread || !mayReadThread(thread, authorized.permissions)) throw new AppError("not_found");
  if (!authorized.permissions.has(permission)) throw new AppError("forbidden");
  return { ...authorized, thread };
}

export type AuthorizedComment = AuthorizedThread & { comment: CommentRow };

/** A comment that isn't deleted, in a thread the actor may read. */
export async function requireComment(
  tx: Transaction,
  actor: Actor | null,
  commentId: string,
  permission: PagePermission,
): Promise<AuthorizedComment> {
  const [found] = await tx
    .select({ threadId: comments.threadId })
    .from(comments)
    .where(eq(comments.id, commentId));
  const authorized = await requireThread(tx, actor, found?.threadId ?? crypto.randomUUID(), "page.view");
  const [comment] = await tx
    .select()
    .from(comments)
    .where(and(eq(comments.id, commentId), sql`${comments.deletedAt} is null`))
    .for("update");
  if (!comment) throw new AppError("not_found");
  if (!authorized.permissions.has(permission)) throw new AppError("forbidden");
  return { ...authorized, comment };
}
