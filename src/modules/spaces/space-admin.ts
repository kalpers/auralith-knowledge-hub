import { and, asc, desc, eq, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { Database } from "@/db";
import { files, pages, sbus, spaces, users } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import { updateVersioned } from "@/infrastructure/transactions/update-versioned";
import { withTransaction } from "@/infrastructure/transactions/with-transaction";
import { writeAuditEvent } from "@/modules/auditing/write-audit-event";
import { requirePermission, type Actor } from "@/modules/permissions/authorize";

import { cancelOpenMoves } from "./space-status";

const owner = alias(users, "space_owner");
const archiver = alias(users, "archiver");
const name = sql<string>`coalesce(${spaces.name}, ${owner.name} || ' (personal space)')`;

/**
 * Archived spaces, for organization admins (C2): name, SBU or owner, who archived it and when, and
 * how many pages and files it holds. Never page titles or content.
 */
export async function listArchivedSpaces(database: Database, actor: Actor | null) {
  return withTransaction(database, async (tx) => {
    const user = await requirePermission(tx, actor, "spaces.manage");
    return tx
      .select({
        id: spaces.id,
        type: spaces.type,
        name,
        sbuName: sbus.name,
        archivedAt: spaces.archivedAt,
        archivedBy: archiver.name,
        version: spaces.version,
        pages: sql<number>`(select count(*)::int from ${pages} p where p.space_id = ${spaces.id})`,
        files: sql<number>`(select count(*)::int from ${files} f join ${pages} p on p.id = f.page_id where p.space_id = ${spaces.id})`,
      })
      .from(spaces)
      .leftJoin(owner, eq(owner.id, spaces.ownerUserId))
      .leftJoin(sbus, eq(sbus.id, spaces.sbuId))
      .leftJoin(archiver, eq(archiver.id, spaces.archivedByUserId))
      .where(and(eq(spaces.organizationId, user.organizationId), eq(spaces.status, "archived")))
      .orderBy(desc(spaces.archivedAt), asc(sql`lower(${name})`), asc(spaces.id));
  });
}

/**
 * Starts permanently deleting an archived space (1.5, 1.11, D3, D4). From now on it gives nobody
 * anything. The worker removes it and everything in it. The name must be typed to confirm.
 */
export async function deleteSpace(
  database: Database,
  actor: Actor | null,
  input: { spaceId: string; confirmName: string; expectedVersion: number },
): Promise<void> {
  await withTransaction(database, async (tx) => {
    const user = await requirePermission(tx, actor, "spaces.manage");
    const [space] = await tx
      .select({
        space: spaces,
        name,
        pages: sql<number>`(select count(*)::int from ${pages} p where p.space_id = ${spaces.id})`,
      })
      .from(spaces)
      .leftJoin(owner, eq(owner.id, spaces.ownerUserId))
      .where(and(eq(spaces.id, input.spaceId), eq(spaces.organizationId, user.organizationId)))
      .for("no key update", { of: spaces });
    // Only archived spaces are shown to organization admins, so others are not found.
    if (!space || space.space.status !== "archived") throw new AppError("not_found");
    if (space.name.trim().toLowerCase() !== input.confirmName.trim().toLowerCase()) {
      throw new AppError("validation_failed");
    }
    await updateVersioned(
      tx,
      spaces,
      { id: space.space.id, expectedVersion: input.expectedVersion },
      { status: "deleting", deletionRequestedAt: sql`now()`, deletionRequestedByUserId: user.id },
    );
    await cancelOpenMoves(tx, actor!, space.space.id, ["move", "copy"]);
    await writeAuditEvent(tx, {
      organizationId: space.space.organizationId,
      event: "spaces.deletion-started",
      actor: { type: "user", userId: user.id },
      target: { type: "space", id: space.space.id },
      sbuId: space.space.sbuId,
      details: { type: space.space.type, pages: space.pages },
      requestId: actor!.requestId,
    });
  });
}

/** Spaces waiting to be removed, oldest first, for the worker. */
export async function listDeletingSpaces(database: Database): Promise<string[]> {
  const rows = await database
    .select({ id: spaces.id })
    .from(spaces)
    .where(eq(spaces.status, "deleting"))
    .orderBy(asc(spaces.deletionRequestedAt), asc(spaces.id));
  return rows.map(({ id }) => id);
}
