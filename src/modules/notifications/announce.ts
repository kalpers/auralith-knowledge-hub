import { and, desc, eq, gte, isNull, lt, sql } from "drizzle-orm";

import type { Database } from "@/db";
import { notifications, pages, pageVersions, users, watches } from "@/db/schema";
import type { OutboxHandlers } from "@/infrastructure/outbox/dispatch-outbox";
import { withTransaction, type Transaction } from "@/infrastructure/transactions/with-transaction";
import { readContent } from "@/modules/pages/content";
import { getPagePermissions } from "@/modules/permissions/page-access";
import { announceVerificationDue } from "@/modules/pages/verification";

import {
  addNotification,
  notificationEventDefinitions,
  PUBLISHED_EMAIL_DELAY_SECONDS,
  queueEmail,
} from "./notification-events";
import type { NotificationKind } from "./notification-kinds";
import { announceCommentEvent } from "./announce-comment";
import { newlyNamed } from "./version-changes";

type Version = typeof pageVersions.$inferSelect;

/** Everyone who could be told, with the most specific reason (D6). Access isn't checked yet. */
async function reasons(
  tx: Transaction,
  page: { id: string; spaceId: string },
  version: Version,
): Promise<Map<string, NotificationKind>> {
  const found = new Map<string, NotificationKind>();
  const watching = await tx
    .select({ userId: watches.userId, pageId: watches.pageId, state: watches.state })
    .from(watches)
    .where(sql`${watches.pageId} = ${page.id} or ${watches.spaceId} = ${page.spaceId}`);
  for (const watch of watching) found.set(watch.userId, "published");
  for (const watch of watching) if (watch.state === "muted") found.delete(watch.userId);

  // Restored content was announced when it was first published (D7).
  if (version.restoredFrom === null) {
    const [before] = await tx
      .select({ content: pageVersions.content, schemaVersion: pageVersions.schemaVersion })
      .from(pageVersions)
      .where(and(eq(pageVersions.pageId, page.id), lt(pageVersions.number, version.number)))
      .orderBy(desc(pageVersions.number))
      .limit(1);
    const { mentioned, assigned } = newlyNamed(
      before && readContent(before.content, before.schemaVersion),
      readContent(version.content, version.schemaVersion),
    );
    for (const userId of mentioned) found.set(userId, "mention");
    for (const userId of assigned) found.set(userId, "task");
  }
  found.delete(version.publishedByUserId);
  return found;
}

/** One unread notice for each person, page and publisher (9.5). */
async function addPublished(
  tx: Transaction,
  values: {
    organizationId: string;
    userId: string;
    pageId: string;
    actorUserId: string;
    number: number;
    sourceEventId: string;
  },
  emailEnabled: boolean,
): Promise<void> {
  const { number, ...rest } = values;
  const same = and(
    eq(notifications.userId, values.userId),
    eq(notifications.pageId, values.pageId),
    eq(notifications.actorUserId, values.actorUserId),
    eq(notifications.kind, "published"),
  );
  // A repeated or late event, already covered, perhaps by a notice that was read since.
  const [covered] = await tx
    .select({ id: notifications.id })
    .from(notifications)
    .where(and(same, gte(notifications.lastVersion, number)))
    .limit(1);
  if (covered) return;

  const [open] = await tx
    .update(notifications)
    .set({ lastVersion: number, updatedAt: sql`clock_timestamp()` })
    .where(and(same, isNull(notifications.readAt)))
    .returning({
      id: notifications.id,
      organizationId: notifications.organizationId,
      // One that waited a day was lost.
      waiting: sql<boolean>`coalesce(${notifications.emailDueAt} > clock_timestamp() - interval '24 hours', false)`,
    });
  if (!open) {
    await addNotification(
      tx,
      { ...rest, kind: "published", firstVersion: number, lastVersion: number },
      emailEnabled,
    );
    return;
  }
  if (!emailEnabled || open.waiting) return;
  await tx
    .update(notifications)
    .set({
      emailDueAt: sql`clock_timestamp() + make_interval(secs => ${PUBLISHED_EMAIL_DELAY_SECONDS})`,
    })
    .where(eq(notifications.id, open.id));
  await queueEmail(tx, open, PUBLISHED_EMAIL_DELAY_SECONDS);
}

async function announce(
  tx: Transaction,
  event: { id: string; pageId: string; number: number },
  emailEnabled: boolean,
): Promise<void> {
  // Notices are delivered side by side (Phase 18 A3). Publishes of one page take turns, so repeated
  // publishes still group into one notice (9.5). Nothing else waits on this lock.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`announce:${event.pageId}`}, 0))`);
  const [page] = await tx.select().from(pages).where(eq(pages.id, event.pageId));
  const [version] = await tx
    .select()
    .from(pageVersions)
    .where(and(eq(pageVersions.pageId, event.pageId), eq(pageVersions.number, event.number)));
  // Purged, trashed or removed since.
  if (!page || page.trashedAt || !version) return;

  const told: [string, NotificationKind][] = [];
  for (const [userId, kind] of await reasons(tx, page, version)) {
    if ((await getPagePermissions(tx, userId, page.id)).has("page.view")) told.push([userId, kind]);
  }
  if (told.length === 0) return;

  // Two runs take turns from here, and the page can't be purged meanwhile.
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
    const values = {
      organizationId: page.organizationId,
      userId,
      pageId: page.id,
      actorUserId: version.publishedByUserId,
      sourceEventId: event.id,
    };
    if (kind === "published") {
      await addPublished(tx, { ...values, number: version.number }, emailEnabled);
    } else {
      await addNotification(
        tx,
        { ...values, kind, firstVersion: version.number, lastVersion: version.number },
        emailEnabled,
      );
    }
  }
}

export function createAnnouncementHandlers(
  database: Database,
  emailEnabled: boolean,
): OutboxHandlers {
  return {
    "notifications.comment-added": async ({ eventId, payload }) => {
      const event = notificationEventDefinitions["notifications.comment-added"].parse(payload);
      await withTransaction(database, (tx) =>
        announceCommentEvent(tx, { id: eventId, ...event }, emailEnabled),
      );
    },
    "notifications.verification-due": async ({ eventId, payload }) => {
      const event = notificationEventDefinitions["notifications.verification-due"].parse(payload);
      await withTransaction(database, (tx) =>
        announceVerificationDue(tx, { id: eventId, ...event }, emailEnabled),
      );
    },
    "notifications.version-published": async ({ eventId, payload }) => {
      const event =
        notificationEventDefinitions["notifications.version-published"].parse(payload);
      await withTransaction(database, (tx) => announce(tx, { id: eventId, ...event }, emailEnabled));
    },
  };
}
