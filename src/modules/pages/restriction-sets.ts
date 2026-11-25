import { and, eq, inArray } from "drizzle-orm";

import { pageRestrictionMembers, pageRestrictions } from "@/db/schema";
import type { Transaction } from "@/infrastructure/transactions/with-transaction";

export type RestrictionSet = {
  id: string;
  pageId: string;
  organizationId: string;
  setByUserId: string;
  members: { userId: string | null; groupId: string | null }[];
};

/** Two sets with the same members exclude the same people. */
const memberKey = (set: Pick<RestrictionSet, "members">) =>
  set.members
    .map(({ userId, groupId }) => `${userId}/${groupId}`)
    .sort()
    .join(",");

export async function loadViewSets(tx: Transaction, pageIds: string[]): Promise<RestrictionSet[]> {
  if (pageIds.length === 0) return [];
  const rows = await tx
    .select()
    .from(pageRestrictions)
    .where(and(inArray(pageRestrictions.pageId, pageIds), eq(pageRestrictions.kind, "view")));
  if (rows.length === 0) return [];
  const members = await tx
    .select()
    .from(pageRestrictionMembers)
    .where(
      inArray(
        pageRestrictionMembers.restrictionId,
        rows.map(({ id }) => id),
      ),
    );
  return rows.map((row) => ({
    id: row.id,
    pageId: row.pageId,
    organizationId: row.organizationId,
    setByUserId: row.setByUserId,
    members: members.filter((member) => member.restrictionId === row.id),
  }));
}

/** Gives a page kept copies of view restrictions it doesn't already have. */
export async function keepViewSets(
  tx: Transaction,
  pageId: string,
  sets: RestrictionSet[],
): Promise<void> {
  if (sets.length === 0) return;
  const present = new Set((await loadViewSets(tx, [pageId])).map(memberKey));
  for (const set of sets) {
    const key = memberKey(set);
    if (present.has(key)) continue;
    present.add(key);
    const [kept] = await tx
      .insert(pageRestrictions)
      .values({
        organizationId: set.organizationId,
        pageId,
        kind: "view",
        source: "kept",
        setByUserId: set.setByUserId,
      })
      .returning({ id: pageRestrictions.id });
    if (set.members.length === 0) continue;
    await tx.insert(pageRestrictionMembers).values(
      set.members.map(({ userId, groupId }) => ({
        organizationId: set.organizationId,
        restrictionId: kept.id,
        userId,
        groupId,
      })),
    );
  }
}

export async function deleteRestrictions(tx: Transaction, restrictionIds: string[]): Promise<void> {
  if (restrictionIds.length === 0) return;
  await tx
    .delete(pageRestrictionMembers)
    .where(inArray(pageRestrictionMembers.restrictionId, restrictionIds));
  await tx.delete(pageRestrictions).where(inArray(pageRestrictions.id, restrictionIds));
}
