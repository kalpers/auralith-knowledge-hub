import { eq } from "drizzle-orm";

import type { Database } from "@/db";
import { notificationPreferences } from "@/db/schema";
import { withTransaction, type Transaction } from "@/infrastructure/transactions/with-transaction";
import { requireUser, type Actor } from "@/modules/permissions/authorize";

import { DEFAULT_EMAIL, type NotificationKind } from "./notification-kinds";

export type Preferences = { autoWatch: boolean; email: Record<NotificationKind, boolean> };

/** What a person chose, or the defaults. */
export async function loadPreferences(tx: Transaction, userId: string): Promise<Preferences> {
  const [row] = await tx
    .select()
    .from(notificationPreferences)
    .where(eq(notificationPreferences.userId, userId));
  if (!row) return { autoWatch: true, email: { ...DEFAULT_EMAIL } };
  return {
    autoWatch: row.autoWatch,
    email: {
      mention: row.emailMention,
      task: row.emailTask,
      share: row.emailShare,
      published: row.emailPublished,
      access_requested: row.emailAccessRequested,
      restriction_removed: row.emailRestrictionRemoved,
      reply: row.emailReply,
      comment: row.emailComment,
      verification_due: row.emailVerificationDue,
    },
  };
}

export async function getMyPreferences(
  database: Database,
  actor: Actor | null,
): Promise<Preferences> {
  return withTransaction(database, async (tx) => {
    const user = await requireUser(tx, actor);
    return loadPreferences(tx, user.id);
  });
}

export async function setMyPreferences(
  database: Database,
  actor: Actor | null,
  input: Preferences,
): Promise<void> {
  await withTransaction(database, async (tx) => {
    const user = await requireUser(tx, actor, { lock: true });
    const values = {
      autoWatch: input.autoWatch,
      emailMention: input.email.mention,
      emailTask: input.email.task,
      emailShare: input.email.share,
      emailPublished: input.email.published,
      emailAccessRequested: input.email.access_requested,
      emailRestrictionRemoved: input.email.restriction_removed,
      emailReply: input.email.reply,
      emailComment: input.email.comment,
      emailVerificationDue: input.email.verification_due,
    };
    await tx
      .insert(notificationPreferences)
      .values({ organizationId: user.organizationId, userId: user.id, ...values })
      .onConflictDoUpdate({ target: notificationPreferences.userId, set: values });
  });
}
