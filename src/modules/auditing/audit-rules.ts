import { z } from "zod";

import { AUDIT_KIND_NAMES, AUDIT_KINDS, type AuditKind } from "./audit-labels";

export const AUDIT_PAGE_SIZE = 50;
export const AUDIT_EXPORT_LIMIT = 10_000;

/** A place in the list: an event's time to the microsecond, as PostgreSQL wrote it, and its ID. */
export type AuditCursor = { at: string; id: string; direction: "older" | "newer" };

const cursorTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

export function encodeCursor(at: string, id: string): string {
  return `${at}_${id}`;
}

/** Anything malformed is no cursor at all: the list starts from the newest. */
export function decodeCursor(value: string | undefined, direction: AuditCursor["direction"]): AuditCursor | undefined {
  if (!value) return undefined;
  const [at, id, ...rest] = value.split("_");
  if (rest.length > 0 || !cursorTime.test(at ?? "") || !z.uuid().safeParse(id).success) return undefined;
  return { at, id, direction };
}

export type AuditFilter = {
  /** The first and last day, in UTC, as YYYY-MM-DD. */
  from?: string;
  to?: string;
  kind?: AuditKind;
  actorUserId?: string;
  targetId?: string;
  /** Organization admins only. */
  sbuId?: string;
};

export const AUDIT_FILTER_NAMES = ["from", "to", "kind", "actor", "target", "sbu"] as const;
export type AuditFilterName = (typeof AUDIT_FILTER_NAMES)[number];

const day = z.iso.date();

/** Reads filters from a query string or form. Values that don't parse are left out. */
export function parseAuditFilter(read: (name: AuditFilterName) => string | undefined): AuditFilter {
  const pick = <T>(schema: z.ZodType<T>, name: AuditFilterName) => {
    const result = schema.safeParse(read(name));
    return result.success ? result.data : undefined;
  };
  const filter: AuditFilter = {
    from: pick(day, "from"),
    to: pick(day, "to"),
    kind: pick(z.enum(AUDIT_KIND_NAMES), "kind"),
    actorUserId: pick(z.uuid(), "actor"),
    targetId: pick(z.uuid(), "target"),
    sbuId: pick(z.uuid(), "sbu"),
  };
  return Object.fromEntries(Object.entries(filter).filter(([, value]) => value !== undefined));
}

/** Which filters were set, for auditing an export without their values (Phase 17 D4). */
export function filtersUsed(filter: AuditFilter): AuditFilterName[] {
  const names: Record<keyof AuditFilter, AuditFilterName> = {
    from: "from",
    to: "to",
    kind: "kind",
    actorUserId: "actor",
    targetId: "target",
    sbuId: "sbu",
  };
  return (Object.keys(names) as (keyof AuditFilter)[])
    .filter((key) => filter[key] !== undefined)
    .map((key) => names[key]);
}

/** The filter as query parameters, for links and the export form. */
export function filterParams(filter: AuditFilter): Record<AuditFilterName, string> {
  return {
    from: filter.from ?? "",
    to: filter.to ?? "",
    kind: filter.kind ?? "",
    actor: filter.actorUserId ?? "",
    target: filter.targetId ?? "",
    sbu: filter.sbuId ?? "",
  };
}

/** The event-name prefixes a kind covers, such as "auth.". */
export function kindPrefixes(kind: AuditKind): string[] {
  return AUDIT_KINDS[kind].domains.map((domain) => `${domain}.`);
}

export function kindOfEvent(event: string): AuditKind | undefined {
  return AUDIT_KIND_NAMES.find((kind) => kindPrefixes(kind).some((prefix) => event.startsWith(prefix)));
}

/**
 * One CSV cell. Quoted always; a leading character a spreadsheet would treat as a formula gets an
 * apostrophe first, so opening the file can't run anything.
 */
export function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function csvRow(values: string[]): string {
  return `${values.map(csvCell).join(",")}\r\n`;
}
