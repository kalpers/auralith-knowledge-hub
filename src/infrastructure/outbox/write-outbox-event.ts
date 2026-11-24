import type { z } from "zod";

import { outboxEvents } from "@/db/schema";
import type { Transaction } from "@/infrastructure/transactions/with-transaction";

import { parseOutboxPayload, type OutboxDefinitions } from "./outbox-definitions";

/** Records an event to deliver once the transaction commits. Returns its ID. */
export async function writeOutboxEvent<D extends OutboxDefinitions, E extends keyof D & string>(
  tx: Transaction,
  definitions: D,
  input: { organizationId: string; event: E; payload: z.infer<D[E]> },
): Promise<string> {
  const [row] = await tx
    .insert(outboxEvents)
    .values({
      organizationId: input.organizationId,
      event: input.event,
      payload: parseOutboxPayload(definitions, input.event, input.payload),
    })
    .returning({ id: outboxEvents.id });
  return row.id;
}
