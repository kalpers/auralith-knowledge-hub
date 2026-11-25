import { and, eq, inArray, isNull, sql } from "drizzle-orm";

import type { Database } from "@/db";
import { notifications } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import { withTransaction, type Transaction } from "@/infrastructure/transactions/with-transaction";
import { requireUser, type Actor } from "@/modules/permissions/authorize";

import { selectVisible, unreadIds } from "./visible";

const PAGE_SIZE = 50;
/** More than this shows as 99+. */
export const COUNTED = 100;
export const KEPT_DAYS = 90;

/** The actor's own notices, newest first. */
export async function listNotifications(
  database: Database,
  actor: Actor | null,
  input: { before?: string } = {},
) {
  return withTransaction(database, async (tx) => {
    const user = await requireUser(tx, actor);
    const rows = await selectVisible(tx, user.id, {
      // Compared in the database, which keeps more of the time than a date here does.
      where: input.before
        ? sql`(${notifications.updatedAt}, ${notifications.id}) < (select l.updated_at, l.id from notifications l where l.id = ${input.before} and l.user_id = ${user.id})`
        : undefined,
      limit: PAGE_SIZE + 1,
    });
    const shown = rows.slice(0, PAGE_SIZE);
    return { notifications: shown, before: rows.length > PAGE_SIZE ? shown.at(-1)!.id : undefined };
  });
}

/** Unread, counted up to a limit. */
export async function countUnread(database: Database, actor: Actor | null): Promise<number> {
  return withTransaction(database, async (tx) => {
    const user = await requireUser(tx, actor);
    return (await unreadIds(tx, user.id, { limit: COUNTED })).length;
  });
}

async function markRead(tx: Transaction, userId: string, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await tx
    .update(notifications)
    .set({ readAt: sql`clock_timestamp()` })
    .where(
      and(
        eq(notifications.userId, userId),
        inArray(notifications.id, ids),
        isNull(notifications.readAt),
      ),
    );
}

/** Marks a notice read. Returns where it leads. Another person's is missing. */
export async function openNotification(
  database: Database,
  actor: Actor | null,
  notificationId: string,
): Promise<{ path: string }> {
  return withTransaction(database, async (tx) => {
    const user = await requireUser(tx, actor);
    const [found] = await selectVisible(tx, user.id, {
      where: eq(notifications.id, notificationId),
      limit: 1,
    });
    if (!found) throw new AppError("not_found");
    await markRead(tx, user.id, [found.id]);
    return { path: found.path };
  });
}

/** Those the actor can see. Hidden ones stay unread. */
export async function markAllRead(database: Database, actor: Actor | null): Promise<void> {
  await withTransaction(database, async (tx) => {
    const user = await requireUser(tx, actor);
    await markRead(tx, user.id, await unreadIds(tx, user.id));
  });
}

export async function markNotificationRead(
  database: Database,
  actor: Actor | null,
  notificationId: string,
): Promise<void> {
  await openNotification(database, actor, notificationId);
}

/** For the hourly cleanup. */
export async function deleteOldNotifications(database: Database): Promise<void> {
  await database
    .delete(notifications)
    .where(sql`${notifications.updatedAt} < clock_timestamp() - make_interval(days => ${KEPT_DAYS})`);
}
