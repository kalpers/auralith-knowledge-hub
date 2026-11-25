import { eq } from "drizzle-orm";

import { spaces } from "@/db/schema";
import type { Transaction } from "@/infrastructure/transactions/with-transaction";
import type { AuditDetails, AuditEventName } from "@/modules/auditing/audit-event-definitions";
import { writeAuditEvent } from "@/modules/auditing/write-audit-event";
import type { Actor } from "@/modules/permissions/authorize";

export type FileEvent = Extract<AuditEventName, `files.${string}`>;

/** Audits a file event with its space's SBU. Never names, checksums or content. */
export async function auditFile<E extends FileEvent>(
  tx: Transaction,
  actor: Actor | "system",
  target: { type: "file" | "page"; id: string },
  page: { organizationId: string; spaceId: string },
  event: E,
  details: AuditDetails<E>,
): Promise<void> {
  const [space] = await tx
    .select({ sbuId: spaces.sbuId })
    .from(spaces)
    .where(eq(spaces.id, page.spaceId));
  await writeAuditEvent(tx, {
    organizationId: page.organizationId,
    event,
    actor: actor === "system" ? { type: "system" } : { type: "user", userId: actor.userId },
    target,
    sbuId: space?.sbuId,
    details,
    requestId: actor === "system" ? undefined : actor.requestId,
  });
}
