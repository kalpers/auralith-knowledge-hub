import { eq } from "drizzle-orm";

import { spaces } from "@/db/schema";
import type { Transaction } from "@/infrastructure/transactions/with-transaction";
import type { AuditDetails, AuditEventName } from "@/modules/auditing/audit-event-definitions";
import { writeAuditEvent, type AuditActor } from "@/modules/auditing/write-audit-event";
import type { Actor } from "@/modules/permissions/authorize";

export type PageEvent = Extract<AuditEventName, `pages.${string}`>;

/** Audits a page event with its space's SBU. Never titles, notes or content. */
export async function auditPage<E extends PageEvent>(
  tx: Transaction,
  actor: Actor | "system",
  page: { id: string; organizationId: string; spaceId: string },
  event: E,
  details: AuditDetails<E>,
): Promise<void> {
  const [space] = await tx
    .select({ sbuId: spaces.sbuId })
    .from(spaces)
    .where(eq(spaces.id, page.spaceId));
  const auditActor: AuditActor =
    actor === "system" ? { type: "system" } : { type: "user", userId: actor.userId };
  await writeAuditEvent(tx, {
    organizationId: page.organizationId,
    event,
    actor: auditActor,
    target: { type: "page", id: page.id },
    sbuId: space?.sbuId,
    details,
    requestId: actor === "system" ? undefined : actor.requestId,
  });
}
