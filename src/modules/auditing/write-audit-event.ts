import { auditEvents } from "@/db/schema";
import type { Transaction } from "@/infrastructure/transactions/with-transaction";

import { parseAuditDetails, type AuditDetails, type AuditEventName } from "./audit-event-definitions";

export type AuditActor = { type: "system" } | { type: "user"; userId: string };

/** Many events of one kind in one statement, for commands that change many records at once. */
export async function writeAuditEvents<E extends AuditEventName>(
  tx: Transaction,
  input: {
    organizationId: string;
    event: E;
    actor: AuditActor;
    sbuId?: string | null;
    requestId?: string;
    targets: { type: string; id: string; details: AuditDetails<E> }[];
  },
): Promise<void> {
  if (input.targets.length === 0) return;
  await tx.insert(auditEvents).values(
    input.targets.map((target) => ({
      organizationId: input.organizationId,
      event: input.event,
      actorType: input.actor.type,
      actorUserId: input.actor.type === "user" ? input.actor.userId : null,
      sbuId: input.sbuId,
      targetType: target.type,
      targetId: target.id,
      details: parseAuditDetails(input.event, target.details),
      requestId: input.requestId,
    })),
  );
}

export async function writeAuditEvent<E extends AuditEventName>(
  tx: Transaction,
  input: {
    organizationId: string;
    event: E;
    actor: AuditActor;
    target: { type: string; id: string };
    details: AuditDetails<E>;
    /** Required in practice for anything about an SBU, its spaces or its groups. */
    sbuId?: string | null;
    requestId?: string;
  },
): Promise<void> {
  await tx.insert(auditEvents).values({
    organizationId: input.organizationId,
    event: input.event,
    actorType: input.actor.type,
    actorUserId: input.actor.type === "user" ? input.actor.userId : null,
    sbuId: input.sbuId,
    targetType: input.target.type,
    targetId: input.target.id,
    details: parseAuditDetails(input.event, input.details),
    requestId: input.requestId,
  });
}
