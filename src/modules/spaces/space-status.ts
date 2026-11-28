import { and, eq, inArray, sql } from "drizzle-orm";

import type { Database } from "@/db";
import { spaceRequests, spaces } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import { updateVersioned } from "@/infrastructure/transactions/update-versioned";
import { withTransaction, type Transaction } from "@/infrastructure/transactions/with-transaction";
import { writeAuditEvent } from "@/modules/auditing/write-audit-event";
import type { Actor } from "@/modules/permissions/authorize";
import { requireSbuPermission } from "@/modules/permissions/sbu-access";
import { requireSpacePermission } from "@/modules/permissions/space-access";

/**
 * An SBU space that the actor's SBU permissions let them archive or reactivate (D1). Viewing it is
 * checked first, so a space they can't see is not found. SBU admins can always view their spaces.
 */
async function requireManagedSpace(
  tx: Transaction,
  actor: Actor | null,
  spaceId: string,
): Promise<typeof spaces.$inferSelect> {
  const { space } = await requireSpacePermission(tx, actor, spaceId, "space.view", { lock: true });
  if (space.type !== "sbu" || !space.sbuId) throw new AppError("forbidden");
  await requireSbuPermission(tx, actor, space.sbuId, "sbu.manage-spaces");
  return space;
}

/** Ends a space's open moves. Its copies may go ahead: an archived space can still be copied. */
export async function cancelOpenMoves(
  tx: Transaction,
  actor: Actor | "system",
  spaceId: string,
  kinds: ("move" | "copy")[] = ["move"],
): Promise<void> {
  const ended = await tx
    .update(spaceRequests)
    .set({
      status: "cancelled",
      closedAt: sql`now()`,
      closedByUserId: actor === "system" ? null : actor.userId,
      version: sql`${spaceRequests.version} + 1`,
    })
    .where(
      and(
        eq(spaceRequests.spaceId, spaceId),
        inArray(spaceRequests.kind, kinds),
        inArray(spaceRequests.status, ["waiting-target", "waiting-organization"]),
      ),
    )
    .returning({
      id: spaceRequests.id,
      kind: spaceRequests.kind,
      organizationId: spaceRequests.organizationId,
      fromSbuId: spaceRequests.fromSbuId,
    });
  for (const request of ended) {
    await writeAuditEvent(tx, {
      organizationId: request.organizationId,
      event: request.kind === "move" ? "spaces.move-cancelled" : "spaces.copy-cancelled",
      actor: actor === "system" ? { type: "system" } : { type: "user", userId: actor.userId },
      target: { type: "space", id: spaceId },
      sbuId: request.fromSbuId,
      details: { spaceRequestId: request.id },
      requestId: actor === "system" ? undefined : actor.requestId,
    });
  }
}

/** Makes an SBU space read only for everyone (1.5, D2). */
export async function archiveSpace(
  database: Database,
  actor: Actor | null,
  input: { spaceId: string; expectedVersion: number },
): Promise<void> {
  await withTransaction(database, async (tx) => {
    const space = await requireManagedSpace(tx, actor, input.spaceId);
    if (space.status !== "active") throw new AppError("conflict");
    await updateVersioned(
      tx,
      spaces,
      { id: space.id, expectedVersion: input.expectedVersion },
      { status: "archived", archivedAt: sql`now()`, archivedByUserId: actor!.userId },
    );
    await cancelOpenMoves(tx, actor!, space.id);
    await writeAuditEvent(tx, {
      organizationId: space.organizationId,
      event: "spaces.archived",
      actor: { type: "user", userId: actor!.userId },
      target: { type: "space", id: space.id },
      sbuId: space.sbuId,
      details: {},
      requestId: actor!.requestId,
    });
  });
}

export async function reactivateSpace(
  database: Database,
  actor: Actor | null,
  input: { spaceId: string; expectedVersion: number },
): Promise<void> {
  await withTransaction(database, async (tx) => {
    const space = await requireManagedSpace(tx, actor, input.spaceId);
    if (space.status !== "archived") throw new AppError("conflict");
    await updateVersioned(
      tx,
      spaces,
      { id: space.id, expectedVersion: input.expectedVersion },
      { status: "active", archivedAt: null, archivedByUserId: null },
    );
    await writeAuditEvent(tx, {
      organizationId: space.organizationId,
      event: "spaces.reactivated",
      actor: { type: "user", userId: actor!.userId },
      target: { type: "space", id: space.id },
      sbuId: space.sbuId,
      details: {},
      requestId: actor!.requestId,
    });
  });
}
