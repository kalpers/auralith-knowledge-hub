import { sql } from "drizzle-orm";
import { z } from "zod";

import { notifications } from "@/db/schema";
import { writeOutboxEvent } from "@/infrastructure/outbox/write-outbox-event";
import type { Transaction } from "@/infrastructure/transactions/with-transaction";

import type { NotificationKind } from "./notification-kinds";

/** IDs and version numbers only. Titles, names and access are looked up at delivery. */
export const notificationEventDefinitions = {
  "notifications.version-published": z.strictObject({ pageId: z.uuid(), number: z.int().positive() }),
  "notifications.email-due": z.strictObject({ notificationId: z.uuid() }),
  // The valid-to date it was due for, so a later verification makes it stale (D6).
  "notifications.verification-due": z.strictObject({ pageId: z.uuid(), validUntil: z.iso.date() }),
  // Mentioned: people newly mentioned in the comment. Edited: only they are told.
  "notifications.comment-added": z.strictObject({
    commentId: z.uuid(),
    mentioned: z.array(z.uuid()).max(500),
    edited: z.boolean(),
  }),
};

/** An email about published changes waits this long, so it covers several (D10). */
export const PUBLISHED_EMAIL_DELAY_SECONDS = 15 * 60;

/** Tells watchers, and people named in the version, after commit. */
export async function announceVersion(
  tx: Transaction,
  page: { id: string; organizationId: string },
  number: number,
): Promise<void> {
  await writeOutboxEvent(tx, notificationEventDefinitions, {
    organizationId: page.organizationId,
    event: "notifications.version-published",
    payload: { pageId: page.id, number },
  });
}

/** Tells people of a comment after commit (D11). */
export async function announceComment(
  tx: Transaction,
  page: { organizationId: string },
  payload: { commentId: string; mentioned: string[]; edited: boolean },
): Promise<void> {
  await writeOutboxEvent(tx, notificationEventDefinitions, {
    organizationId: page.organizationId,
    event: "notifications.comment-added",
    payload: { ...payload, mentioned: payload.mentioned.slice(0, 500) },
  });
}

/** Queues the email of a notice. Its row says that one is waiting. */
export async function queueEmail(
  tx: Transaction,
  notice: { id: string; organizationId: string },
  delaySeconds: number,
): Promise<void> {
  await writeOutboxEvent(tx, notificationEventDefinitions, {
    organizationId: notice.organizationId,
    event: "notifications.email-due",
    payload: { notificationId: notice.id },
    delaySeconds,
  });
}

export type NewNotification = {
  organizationId: string;
  userId: string;
  kind: NotificationKind;
  pageId: string;
  actorUserId: string;
  accessRequestId?: string;
  commentId?: string;
  firstVersion?: number;
  lastVersion?: number;
  note?: string | null;
  sourceEventId?: string;
};

/** Adds a notice, and queues its email. A repeat of the same outbox event adds nothing. */
export async function addNotification(
  tx: Transaction,
  values: NewNotification,
  emailEnabled: boolean,
): Promise<void> {
  const delay = values.kind === "published" ? PUBLISHED_EMAIL_DELAY_SECONDS : 0;
  const [created] = await tx
    .insert(notifications)
    .values({
      ...values,
      updatedAt: sql`clock_timestamp()`,
      emailDueAt: emailEnabled
        ? sql`clock_timestamp() + make_interval(secs => ${delay})`
        : null,
    })
    .onConflictDoNothing()
    .returning({ id: notifications.id, organizationId: notifications.organizationId });
  if (created && emailEnabled) await queueEmail(tx, created, delay);
}
