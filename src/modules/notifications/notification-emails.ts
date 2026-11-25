import { and, eq, sql } from "drizzle-orm";

import { appUrl } from "@/config/runtime";
import type { Database } from "@/db";
import { notifications, users } from "@/db/schema";
import type { Mailer } from "@/infrastructure/email/mailer";
import type { OutboxHandlers } from "@/infrastructure/outbox/dispatch-outbox";
import { withTransaction } from "@/infrastructure/transactions/with-transaction";

import { notificationEmail } from "./notification-text";
import { loadPreferences } from "./preferences";
import { selectVisible } from "./visible";

/**
 * Sends the email of a notice, unless it was read, the person can no longer see it or chose not to
 * have it, or it is more than 24 hours late.
 */
export function createNotificationEmailHandlers(database: Database, send: Mailer): OutboxHandlers {
  return {
    "notifications.email-due": async ({ payload, signal }) => {
      const id = String(payload.notificationId);
      const message = await withTransaction(database, async (tx) => {
        const [row] = await tx
          .select({
            userId: notifications.userId,
            kind: notifications.kind,
            email: users.email,
            due: sql<boolean>`coalesce(${notifications.emailDueAt} > clock_timestamp() - interval '24 hours', false)`,
          })
          .from(notifications)
          .innerJoin(users, eq(users.id, notifications.userId))
          .where(and(eq(notifications.id, id), eq(users.status, "active")));
        if (!row?.email || !row.due) return undefined;
        if (!(await loadPreferences(tx, row.userId)).email[row.kind]) return undefined;
        const [notice] = await selectVisible(tx, row.userId, {
          unreadOnly: true,
          where: eq(notifications.id, id),
          limit: 1,
        });
        if (!notice) return undefined;
        return {
          to: row.email,
          ...notificationEmail(notice, {
            page: appUrl(notice.path),
            choices: appUrl("/account/notifications"),
          }),
        };
      });
      if (message) await send(message, signal);
      await database
        .update(notifications)
        .set({ emailDueAt: null })
        .where(eq(notifications.id, id));
    },
  };
}
