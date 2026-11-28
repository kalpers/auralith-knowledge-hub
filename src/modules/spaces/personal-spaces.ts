import { and, eq, sql } from "drizzle-orm";

import type { Database } from "@/db";
import { spaces, users } from "@/db/schema";
import { withTransaction, type Transaction } from "@/infrastructure/transactions/with-transaction";
import { writeAuditEvent, type AuditActor } from "@/modules/auditing/write-audit-event";
import type { Actor } from "@/modules/permissions/authorize";

type Owner = { id: string; organizationId: string };

/** Every active user has one. Does nothing if it exists. */
export async function ensurePersonalSpace(
  tx: Transaction,
  owner: Owner,
  actor: AuditActor,
  requestId?: string,
): Promise<void> {
  const [created] = await tx
    .insert(spaces)
    .values({ organizationId: owner.organizationId, type: "personal", ownerUserId: owner.id })
    .onConflictDoNothing({ target: spaces.ownerUserId })
    .returning({ id: spaces.id });
  if (!created) return;
  await writeAuditEvent(tx, {
    organizationId: owner.organizationId,
    event: "spaces.created",
    actor,
    target: { type: "space", id: created.id },
    details: { type: "personal" },
    requestId,
  });
}

/** For users who became active before personal spaces existed. */
export async function ensurePersonalSpaces(database: Database): Promise<void> {
  await withTransaction(database, async (tx) => {
    const active = await tx
      .select({ id: users.id, organizationId: users.organizationId })
      .from(users)
      .where(eq(users.status, "active"));
    for (const user of active) await ensurePersonalSpace(tx, user, { type: "system" });
  });
}

async function setStatus(
  tx: Transaction,
  actor: Actor,
  owner: Owner,
  status: "active" | "archived",
): Promise<void> {
  const [changed] = await tx
    .update(spaces)
    .set({
      status,
      archivedAt: status === "archived" ? sql`now()` : null,
      archivedByUserId: status === "archived" ? actor.userId : null,
      version: sql`${spaces.version} + 1`,
    })
    .where(
      and(
        eq(spaces.ownerUserId, owner.id),
        eq(spaces.status, status === "active" ? "archived" : "active"),
      ),
    )
    .returning({ id: spaces.id });
  if (!changed) return;
  await writeAuditEvent(tx, {
    organizationId: owner.organizationId,
    event: status === "active" ? "spaces.reactivated" : "spaces.archived",
    actor: { type: "user", userId: actor.userId },
    target: { type: "space", id: changed.id },
    details: {},
    requestId: actor.requestId,
  });
}

/** For deactivation (1.9). */
export async function archivePersonalSpace(
  tx: Transaction,
  actor: Actor,
  owner: Owner,
): Promise<void> {
  await setStatus(tx, actor, owner, "archived");
}

/** For reactivation. */
export async function reactivatePersonalSpace(
  tx: Transaction,
  actor: Actor,
  owner: Owner,
): Promise<void> {
  await ensurePersonalSpace(tx, owner, { type: "user", userId: actor.userId }, actor.requestId);
  await setStatus(tx, actor, owner, "active");
}
