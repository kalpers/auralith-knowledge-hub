import { and, eq, sql } from "drizzle-orm";

import { spaceGrants, spaces } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import type { Transaction } from "@/infrastructure/transactions/with-transaction";
import { writeAuditEvent } from "@/modules/auditing/write-audit-event";
import type { Actor } from "@/modules/permissions/authorize";

type SpaceRow = typeof spaces.$inferSelect;
/** Callers hold the SBU's lock, so creating, renaming and moving spaces into it take turns. */
export async function assertNameFree(
  tx: Transaction,
  sbuId: string,
  name: string,
  exceptSpaceId?: string,
): Promise<void> {
  const [taken] = await tx
    .select({ id: spaces.id })
    .from(spaces)
    .where(and(eq(spaces.sbuId, sbuId), sql`lower(${spaces.name}) = lower(${name})`));
  if (taken && taken.id !== exceptSpaceId) throw new AppError("conflict");
}

/** What an SBU's members get on a space it owns, unless changed (10.3). */
export const SBU_DEFAULT_GRANTS = ["space.view", "space.comment", "space.edit"] as const;

/** Gives the owning SBU its default grants, replacing any it held as a share. */
export async function grantSbuDefaults(
  tx: Transaction,
  space: { id: string; organizationId: string },
  sbuId: string,
): Promise<void> {
  await tx
    .delete(spaceGrants)
    .where(and(eq(spaceGrants.spaceId, space.id), eq(spaceGrants.sbuId, sbuId)));
  await tx.insert(spaceGrants).values(
    SBU_DEFAULT_GRANTS.map((permission) => ({
      organizationId: space.organizationId,
      spaceId: space.id,
      sbuId,
      permission,
    })),
  );
}

/** A new SBU space with the default grants. The SBU is authorized and locked. */
export async function insertSbuSpace(
  tx: Transaction,
  actor: Actor,
  sbu: { id: string; organizationId: string },
  input: { name: string; description: string },
): Promise<SpaceRow> {
  await assertNameFree(tx, sbu.id, input.name);
  const [space] = await tx
    .insert(spaces)
    .values({
      organizationId: sbu.organizationId,
      type: "sbu",
      sbuId: sbu.id,
      name: input.name,
      description: input.description,
    })
    .returning();
  await grantSbuDefaults(tx, space, sbu.id);
  await writeAuditEvent(tx, {
    organizationId: sbu.organizationId,
    event: "spaces.created",
    actor: { type: "user", userId: actor.userId },
    target: { type: "space", id: space.id },
    sbuId: sbu.id,
    details: { type: "sbu" },
    requestId: actor.requestId,
  });
  return space;
}
