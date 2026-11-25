import { and, eq, inArray, isNull, or } from "drizzle-orm";

import { notificationPreferences, users, watches } from "@/db/schema";
import type { Transaction } from "@/infrastructure/transactions/with-transaction";

/**
 * Makes people who created or edited a page watch it (9.2), unless they turned that off or muted the
 * page. Watching gives no access.
 */
export async function autoWatch(
  tx: Transaction,
  page: { id: string; organizationId: string },
  userIds: string[],
): Promise<void> {
  if (userIds.length === 0) return;
  const people = await tx
    .select({ id: users.id })
    .from(users)
    .leftJoin(notificationPreferences, eq(notificationPreferences.userId, users.id))
    .where(
      and(
        inArray(users.id, userIds),
        eq(users.status, "active"),
        or(isNull(notificationPreferences.id), eq(notificationPreferences.autoWatch, true)),
      ),
    );
  if (people.length === 0) return;
  await tx
    .insert(watches)
    .values(
      people.map(({ id }) => ({
        organizationId: page.organizationId,
        userId: id,
        pageId: page.id,
        state: "watching" as const,
      })),
    )
    .onConflictDoNothing();
}
