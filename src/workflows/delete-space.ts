import { and, asc, eq } from "drizzle-orm";

import type { Database } from "@/db";
import {
  favorites,
  pages,
  pageSlugs,
  recentItems,
  spaceGrants,
  spaceRequests,
  spaces,
  templates,
  users,
  watches,
} from "@/db/schema";
import { withTransaction } from "@/infrastructure/transactions/with-transaction";
import { writeAuditEvent } from "@/modules/auditing/write-audit-event";
import { purgePageRow } from "@/modules/pages/trash";
import { listDeletingSpaces } from "@/modules/spaces/space-admin";
import { ensurePersonalSpace } from "@/modules/spaces/personal-spaces";

export const PAGES_PER_BATCH = 50;

/**
 * Removes spaces marked for deletion (D4): their pages, PAGES_PER_BATCH to a transaction, as purging
 * a trashed page does (C1), then what refers to the space, then the space. Stops after `batches`
 * transactions, so the worker can do other work, and carries on where it stopped next time.
 * Returns how many batches ran.
 */
export async function purgeDeletingSpaces(
  database: Database,
  options: { batches?: number } = {},
): Promise<number> {
  let left = options.batches ?? 40;
  for (const spaceId of await listDeletingSpaces(database)) {
    while (left > 0) {
      left -= 1;
      const finished = await withTransaction(database, async (tx) => {
        const [space] = await tx
          .select()
          .from(spaces)
          .where(and(eq(spaces.id, spaceId), eq(spaces.status, "deleting")))
          .for("update", { skipLocked: true });
        // Gone already, or another worker has it.
        if (!space) return true;
        const batch = await tx
          .select()
          .from(pages)
          .where(eq(pages.spaceId, space.id))
          .orderBy(asc(pages.id))
          .limit(PAGES_PER_BATCH);
        for (const page of batch) await purgePageRow(tx, page);
        if (batch.length > 0) return false;

        await tx.delete(templates).where(eq(templates.spaceId, space.id));
        await tx.delete(spaceGrants).where(eq(spaceGrants.spaceId, space.id));
        await tx.delete(favorites).where(eq(favorites.spaceId, space.id));
        await tx.delete(recentItems).where(eq(recentItems.spaceId, space.id));
        await tx.delete(watches).where(eq(watches.spaceId, space.id));
        // Addresses of pages that moved out of it.
        await tx.delete(pageSlugs).where(eq(pageSlugs.spaceId, space.id));
        await tx
          .update(spaceRequests)
          .set({ copySpaceId: null })
          .where(eq(spaceRequests.copySpaceId, space.id));
        await tx
          .delete(spaceRequests)
          .where(eq(spaceRequests.spaceId, space.id));
        await tx.delete(spaces).where(eq(spaces.id, space.id));
        await writeAuditEvent(tx, {
          organizationId: space.organizationId,
          event: "spaces.deleted",
          actor: { type: "system" },
          target: { type: "space", id: space.id },
          sbuId: space.sbuId,
          details: {},
        });
        // Someone who came back since gets a new, empty personal space (D6).
        if (space.ownerUserId) {
          const [person] = await tx
            .select({ id: users.id, organizationId: users.organizationId, status: users.status })
            .from(users)
            .where(eq(users.id, space.ownerUserId));
          if (person?.status === "active") await ensurePersonalSpace(tx, person, { type: "system" });
        }
        return true;
      });
      if (finished) break;
    }
  }
  return (options.batches ?? 40) - left;
}
