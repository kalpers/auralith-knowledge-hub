import { z } from "zod";

/**
 * Every audit event and the details it may hold: IDs and small values only.
 * Never names, titles, page content, passwords, tokens or secrets.
 */
export const auditEventDefinitions = {
  "organization.created": z.strictObject({}),
} as const;

export type AuditEventName = keyof typeof auditEventDefinitions;
export type AuditDetails<E extends AuditEventName> = z.infer<(typeof auditEventDefinitions)[E]>;

export function parseAuditDetails(event: string, details: unknown): Record<string, unknown> {
  if (!Object.hasOwn(auditEventDefinitions, event)) throw new Error("Unknown audit event");
  return auditEventDefinitions[event as AuditEventName].parse(details);
}
