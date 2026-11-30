import { eq, sql, type AnyColumn, type SQL } from "drizzle-orm";

import type { Database } from "@/db";
import { organizations } from "@/db/schema";
import { withTransaction } from "@/infrastructure/transactions/with-transaction";
import { KEEP_DISCARDED_DAYS } from "@/modules/pages/discarded-drafts";
import { KEPT_DAYS as NOTIFICATION_DAYS } from "@/modules/notifications/notifications";
import { SESSION_MAX_DAYS } from "@/modules/auth/sessions";
import { requireUser, type Actor } from "@/modules/permissions/authorize";

/** "Keep trash for", in days (2.13, Phase 17 D8). */
export const TRASH_DAYS = { min: 30, max: 365, default: 90 } as const;

/** Delivered email and notices in the outbox (Phase 1 D14). */
export const DELIVERED_DAYS = 30;

/** Older than the organization's trash period, for a row with an `organization_id`. */
export function pastTrashPeriod(trashedAt: AnyColumn, organizationId: AnyColumn): SQL {
  return sql`${trashedAt} < clock_timestamp() - make_interval(days => (select o.trash_days from ${organizations} o where o.id = ${organizationId}))`;
}

/** The periods shown under "Data kept" (Phase 17 D9). Audit rows are kept always (C1). */
export function retentionPeriods(trashDays: number) {
  return {
    trashDays,
    discardedDraftDays: KEEP_DISCARDED_DAYS,
    notificationDays: NOTIFICATION_DAYS,
    sessionDays: SESSION_MAX_DAYS,
    deliveredDays: DELIVERED_DAYS,
  };
}

/** How long trash is kept, for screens that say so. Any signed-in person may know it. */
export async function getTrashDays(database: Database, actor: Actor | null): Promise<number> {
  return withTransaction(database, async (tx) => {
    const user = await requireUser(tx, actor);
    const [row] = await tx
      .select({ trashDays: organizations.trashDays })
      .from(organizations)
      .where(eq(organizations.id, user.organizationId));
    return row.trashDays;
  });
}
