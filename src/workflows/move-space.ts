import { and, eq, inArray, or } from "drizzle-orm";

import type { Database } from "@/db";
import { groups, sbus, spaceGrants, spaces } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import { withTransaction } from "@/infrastructure/transactions/with-transaction";
import { requirePermission, type Actor } from "@/modules/permissions/authorize";
import { lockSpaces } from "@/modules/permissions/page-access";
import { advance, auditRequest, requireRequest } from "@/modules/spaces/space-requests";
import { assertNameFree, grantSbuDefaults } from "@/modules/spaces/space-rows";

/**
 * An organization admin moves a space whose move both SBUs approved (1.6, D18). Grants to the old
 * SBU and its groups end, and the new SBU gets the defaults of a new space. Pages, restrictions,
 * templates and other grants are unchanged. The organization admin gains no access to it.
 */
export async function carryOutSpaceMove(
  database: Database,
  actor: Actor | null,
  input: { requestId: string; name?: string },
): Promise<void> {
  await withTransaction(database, async (tx) => {
    await requirePermission(tx, actor, "spaces.manage");
    const { request: found } = await requireRequest(tx, actor, input.requestId);
    await lockSpaces(tx, [found.spaceId]);
    const { request } = await requireRequest(tx, actor, input.requestId, "carry-out");
    // Moves into one SBU, and creating and renaming its spaces, take turns.
    for (const id of [request.fromSbuId!, request.toSbuId].sort()) {
      await tx.select({ id: sbus.id }).from(sbus).where(eq(sbus.id, id)).for("no key update");
    }
    const [space] = await tx.select().from(spaces).where(eq(spaces.id, request.spaceId));
    // Archived, or moved some other way since it was approved.
    if (space.status !== "active" || space.sbuId !== request.fromSbuId) {
      throw new AppError("conflict");
    }
    const name = input.name ?? request.name;
    await assertNameFree(tx, request.toSbuId, name);

    const oldGroups = tx
      .select({ id: groups.id })
      .from(groups)
      .where(eq(groups.sbuId, request.fromSbuId!));
    await tx
      .delete(spaceGrants)
      .where(
        and(
          eq(spaceGrants.spaceId, space.id),
          or(eq(spaceGrants.sbuId, request.fromSbuId!), inArray(spaceGrants.groupId, oldGroups)),
        ),
      );
    await grantSbuDefaults(tx, space, request.toSbuId);
    await tx
      .update(spaces)
      .set({ sbuId: request.toSbuId, name, version: space.version + 1 })
      .where(eq(spaces.id, space.id));
    await advance(tx, actor!, request, "carry-out", { name });
    // Recorded under the SBU that owns it now. The old one is in the details.
    await auditRequest(tx, actor!, { ...request, fromSbuId: request.toSbuId }, "spaces.moved", {
      spaceRequestId: request.id,
      fromSbuId: request.fromSbuId!,
      toSbuId: request.toSbuId,
    });
  });
}
