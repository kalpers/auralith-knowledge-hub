import { and, asc, desc, eq, inArray, or, sql, type SQL } from "drizzle-orm";

import type { Database } from "@/db";
import { auditEvents, drawingIconPacks, embedSites, files, groups, organizations, pages, sbus, spaces, users } from "@/db/schema";
import { withTransaction, type Transaction } from "@/infrastructure/transactions/with-transaction";
import { requirePermission, requireUser, type Actor, type AuthorizedUser } from "@/modules/permissions/authorize";
import { pageFilterIn } from "@/modules/permissions/page-access";
import { requireSbuPermission, sbusWith } from "@/modules/permissions/sbu-access";
import { spaceAccess } from "@/modules/permissions/space-access";

import { AUDIT_DETAIL_LABELS, AUDIT_EVENT_LABELS } from "./audit-labels";
import {
  AUDIT_EXPORT_LIMIT,
  AUDIT_PAGE_SIZE,
  csvRow,
  encodeCursor,
  filtersUsed,
  kindPrefixes,
  type AuditCursor,
  type AuditFilter,
} from "./audit-rules";
import type { AuditEventName } from "./audit-event-definitions";
import { writeAuditEvent } from "./write-audit-event";

/** Organization admins see every event; SBU admins their own SBU's (13.7, Phase 17 D1). */
export type AuditScope = { type: "organization" } | { type: "sbu"; sbuId: string };

type Kind = "user" | "sbu" | "group" | "space" | "page" | "file" | "template" | "organization" | "site" | "pack";

/** What a viewer may not see is labeled by kind only, the same whether hidden or gone (C2). */
const HIDDEN: Record<Kind, string> = {
  user: "A person",
  sbu: "An SBU",
  group: "A group",
  space: "A space",
  page: "A page you can't open",
  file: "A file",
  template: "A template",
  organization: "The organization",
  site: "An embed site",
  pack: "A drawing icon pack",
};

/** Detail fields that hold IDs, and what kind of thing each names. */
const ID_FIELDS: Record<string, Kind> = {
  userId: "user",
  userIds: "user",
  fromUserId: "user",
  toUserId: "user",
  authorUserId: "user",
  groupIds: "group",
  toSbuId: "sbu",
  fromSbuId: "sbu",
  spaceId: "space",
  fromSpaceId: "space",
  toSpaceId: "space",
  copySpaceId: "space",
  pageId: "page",
  fromPageId: "page",
  fromParentId: "page",
  toParentId: "page",
  fromFileId: "file",
  templateId: "template",
  siteId: "site",
  packId: "pack",
};

/** Detail fields that are IDs with nothing to show: the label is enough. */
const UNSHOWN_IDS = new Set(["spaceRequestId", "commentId"]);

export type AuditEntry = {
  id: string;
  at: Date;
  event: string;
  label: string;
  actor: { id: string | null; label: string };
  sbu: string | null;
  target: { type: string; id: string; label: string };
  details: { label: string; value: string }[];
};

export type AuditListing = { entries: AuditEntry[]; older?: string; newer?: string };

async function authorize(tx: Transaction, actor: Actor | null, scope: AuditScope): Promise<AuthorizedUser> {
  if (scope.type === "organization") return requirePermission(tx, actor, "audit.view");
  return (await requireSbuPermission(tx, actor, scope.sbuId, "sbu.view-audit")).user;
}

const utcDay = (value: string) => sql`(${value}::date)::timestamp at time zone 'UTC'`;

function conditions(user: AuthorizedUser, scope: AuditScope, filter: AuditFilter): SQL {
  const parts: (SQL | undefined)[] = [
    eq(auditEvents.organizationId, user.organizationId),
    scope.type === "sbu" ? eq(auditEvents.sbuId, scope.sbuId) : undefined,
    scope.type === "organization" && filter.sbuId ? eq(auditEvents.sbuId, filter.sbuId) : undefined,
    filter.from ? sql`${auditEvents.occurredAt} >= ${utcDay(filter.from)}` : undefined,
    filter.to ? sql`${auditEvents.occurredAt} < ${utcDay(filter.to)} + interval '1 day'` : undefined,
    filter.kind
      ? or(...kindPrefixes(filter.kind).map((prefix) => sql`${auditEvents.event} like ${`${prefix}%`}`))
      : undefined,
    filter.actorUserId ? eq(auditEvents.actorUserId, filter.actorUserId) : undefined,
    // The item itself, or a person or item named in the details. IDs are UUIDs, so text matching
    // can't find part of another value.
    filter.targetId
      ? or(
          eq(auditEvents.targetId, filter.targetId),
          sql`${auditEvents.details}::text like ${`%"${filter.targetId}"%`}`,
        )
      : undefined,
  ];
  return and(...parts.filter((part) => part !== undefined))!;
}

// Microseconds, so paging never skips or repeats events written in the same millisecond.
const exactTime = sql<string>`to_char(${auditEvents.occurredAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

async function selectRows(tx: Transaction, where: SQL, cursor: AuditCursor | undefined, limit: number) {
  const position = sql`(${auditEvents.occurredAt}, ${auditEvents.id})`;
  const at = cursor && sql`(${cursor.at}::timestamptz, ${cursor.id}::uuid)`;
  const newer = cursor?.direction === "newer";
  const rows = await tx
    .select({
      id: auditEvents.id,
      at: exactTime,
      occurredAt: auditEvents.occurredAt,
      event: auditEvents.event,
      actorUserId: auditEvents.actorUserId,
      sbuId: auditEvents.sbuId,
      targetType: auditEvents.targetType,
      targetId: auditEvents.targetId,
      details: auditEvents.details,
    })
    .from(auditEvents)
    .where(and(where, at ? (newer ? sql`${position} > ${at}` : sql`${position} < ${at}`) : undefined))
    .orderBy(...(newer ? [asc(auditEvents.occurredAt), asc(auditEvents.id)] : [desc(auditEvents.occurredAt), desc(auditEvents.id)]))
    .limit(limit + 1);
  const more = rows.length > limit;
  const page = rows.slice(0, limit);
  return { rows: newer ? page.reverse() : page, more };
}

type Row = Awaited<ReturnType<typeof selectRows>>["rows"][number];

/** Every ID the rows name, by kind. */
function collectIds(rows: Row[]): Map<Kind, Set<string>> {
  const ids = new Map<Kind, Set<string>>();
  const add = (kind: Kind, id: unknown) => {
    if (typeof id !== "string") return;
    if (!ids.has(kind)) ids.set(kind, new Set());
    ids.get(kind)!.add(id);
  };
  for (const row of rows) {
    add("user", row.actorUserId);
    add("sbu", row.sbuId);
    add(row.targetType as Kind, row.targetId);
    for (const [key, value] of Object.entries(row.details)) {
      const kind = key === "principalId" ? principalKind(row.details) : ID_FIELDS[key];
      if (!kind) continue;
      for (const id of Array.isArray(value) ? value : [value]) add(kind, id);
    }
  }
  return ids;
}

function principalKind(details: Record<string, unknown>): Kind | undefined {
  const type = details.principalType;
  return type === "user" || type === "group" || type === "sbu" ? type : undefined;
}

/**
 * Names for everything the rows mention, only where the viewer may see them today through the
 * existing access rules (C2): page titles only for pages they can view, space names only for
 * spaces they can view (or archived ones, for organization admins, as on their space screen).
 */
async function resolveLabels(tx: Transaction, user: AuthorizedUser, ids: Map<Kind, Set<string>>) {
  const labels = new Map<string, string>();
  const list = (kind: Kind) => [...(ids.get(kind) ?? [])];

  const people = list("user");
  if (people.length > 0) {
    for (const row of await tx
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(and(eq(users.organizationId, user.organizationId), inArray(users.id, people)))) {
      labels.set(row.id, row.name);
    }
  }

  const sbuIds = list("sbu");
  if (sbuIds.length > 0) {
    // SBU names are visible to everyone in the organization.
    for (const row of await tx
      .select({ id: sbus.id, name: sbus.name })
      .from(sbus)
      .where(and(eq(sbus.organizationId, user.organizationId), inArray(sbus.id, sbuIds)))) {
      labels.set(row.id, row.name);
    }
  }

  const groupIds = list("group");
  if (groupIds.length > 0) {
    const organizationGroups = user.permissions.has("groups.manage") ? sql`${groups.sbuId} is null` : sql`false`;
    for (const row of await tx
      .select({ id: groups.id, name: groups.name })
      .from(groups)
      .where(
        and(
          eq(groups.organizationId, user.organizationId),
          inArray(groups.id, groupIds),
          or(organizationGroups, sql`${groups.sbuId} in ${sbusWith(user, "sbu.manage-groups")}`),
        ),
      )) {
      labels.set(row.id, row.name);
    }
  }

  const spaceIds = list("space");
  if (spaceIds.length > 0) {
    const archivedForAdmins = user.permissions.has("spaces.manage")
      ? sql`s.status in ('archived', 'deleting')`
      : sql`false`;
    const rows = await tx.execute<{ id: string; name: string }>(sql`
      select s.id, coalesce(s.name, o.name || ' (personal space)') as name
      from ${spaces} s
      left join ${users} o on o.id = s.owner_user_id
      where s.organization_id = ${user.organizationId}
        and s.id in ${sql`(${sql.join(spaceIds.map((id) => sql`${id}::uuid`), sql`, `)})`}
        and (
          ${archivedForAdmins}
          or s.id in (select a.space_id from ${spaceAccess(user.id)} a where a.permission = 'space.view')
        )`);
    for (const row of rows) labels.set(row.id, row.name);
  }

  const pageIds = list("page");
  const fileIds = list("file");
  if (pageIds.length > 0 || fileIds.length > 0) {
    const fileRows =
      fileIds.length > 0
        ? await tx
            .select({ id: files.id, name: files.name, pageId: files.pageId, spaceId: pages.spaceId })
            .from(files)
            .innerJoin(pages, eq(pages.id, files.pageId))
            .where(and(eq(files.organizationId, user.organizationId), inArray(files.id, fileIds)))
        : [];
    const wanted = [...new Set([...pageIds, ...fileRows.map((file) => file.pageId)])];
    const located = await tx
      .select({ id: pages.id, spaceId: pages.spaceId })
      .from(pages)
      .where(and(eq(pages.organizationId, user.organizationId), inArray(pages.id, wanted)));
    const inSpaces = [...new Set(located.map((page) => page.spaceId))];
    const viewable =
      located.length > 0
        ? await tx
            .select({ id: pages.id, title: pages.title })
            .from(pages)
            .where(and(inArray(pages.id, wanted), pageFilterIn(user.id, "page.view", inSpaces)))
        : [];
    const visible = new Set(viewable.map((page) => page.id));
    for (const page of viewable) if (pageIds.includes(page.id)) labels.set(page.id, page.title);
    for (const file of fileRows) if (visible.has(file.pageId)) labels.set(file.id, file.name);
  }

  if (ids.has("organization")) {
    const [row] = await tx
      .select({ id: organizations.id, name: organizations.name })
      .from(organizations)
      .where(eq(organizations.id, user.organizationId));
    labels.set(row.id, row.name);
  }

  const siteIds = list("site");
  if (siteIds.length > 0 && user.permissions.has("organization.manage-settings")) {
    for (const row of await tx
      .select({ id: embedSites.id, host: embedSites.host })
      .from(embedSites)
      .where(and(eq(embedSites.organizationId, user.organizationId), inArray(embedSites.id, siteIds)))) {
      labels.set(row.id, row.host);
    }
  }

  const packIds = list("pack");
  if (packIds.length > 0 && user.permissions.has("drawing-icons.manage")) {
    for (const row of await tx
      .select({ id: drawingIconPacks.id, name: drawingIconPacks.name })
      .from(drawingIconPacks)
      .where(and(eq(drawingIconPacks.organizationId, user.organizationId), inArray(drawingIconPacks.id, packIds)))) {
      labels.set(row.id, row.name);
    }
  }

  return (kind: Kind, id: string) => labels.get(id) ?? HIDDEN[kind];
}

function detailValue(key: string, value: unknown, details: Record<string, unknown>, label: (kind: Kind, id: string) => string): string {
  const kind = key === "principalId" ? principalKind(details) : ID_FIELDS[key];
  if (value === null) return key === "principalId" ? "Everyone" : "Top level";
  if (kind) return (Array.isArray(value) ? value : [value]).map((id) => label(kind, String(id))).join(", ") || "Nobody";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value)) {
    return value.map((item) => String(item).replace(/^space\./, "")).join(", ") || "None";
  }
  return String(value);
}

function toEntry(row: Row, label: (kind: Kind, id: string) => string): AuditEntry {
  const known = row.targetType as Kind;
  return {
    id: row.id,
    at: row.occurredAt,
    event: row.event,
    label: AUDIT_EVENT_LABELS[row.event as AuditEventName] ?? row.event,
    actor: row.actorUserId
      ? { id: row.actorUserId, label: label("user", row.actorUserId) }
      : { id: null, label: "Auralith Knowledge Hub" },
    sbu: row.sbuId ? label("sbu", row.sbuId) : null,
    target: {
      type: row.targetType,
      id: row.targetId,
      label: known in HIDDEN ? label(known, row.targetId) : row.targetType,
    },
    details: Object.entries(row.details)
      .filter(([key]) => !UNSHOWN_IDS.has(key))
      .map(([key, value]) => ({
        label: AUDIT_DETAIL_LABELS[key] ?? key,
        value: detailValue(key, value, row.details, label),
      })),
  };
}

/** One screen of the audit log, newest first, with places for "Older" and "Newer" (D2). */
export async function listAuditEvents(
  database: Database,
  actor: Actor | null,
  input: { scope: AuditScope; filter: AuditFilter; cursor?: AuditCursor },
): Promise<AuditListing> {
  return withTransaction(database, async (tx) => {
    const user = await authorize(tx, actor, input.scope);
    const where = conditions(user, input.scope, input.filter);
    const { rows, more } = await selectRows(tx, where, input.cursor, AUDIT_PAGE_SIZE);
    const label = await resolveLabels(tx, user, collectIds(rows));
    const first = rows[0];
    const last = rows.at(-1);
    const newerExists = input.cursor && (input.cursor.direction === "older" || more);
    const olderExists = input.cursor?.direction === "newer" || more;
    return {
      entries: rows.map((row) => toEntry(row, label)),
      older: olderExists && last ? encodeCursor(last.at, last.id) : undefined,
      newer: newerExists && first ? encodeCursor(first.at, first.id) : undefined,
    };
  });
}

const CSV_HEADER = ["Time (UTC)", "Event", "Code", "By", "SBU", "About", "About ID", "Details"];

/**
 * Up to 10,000 events as CSV, with the same filter, labels and hiding as the screen (D4). The
 * export itself is audited, with the row count and which filters were set.
 */
export async function exportAuditEvents(
  database: Database,
  actor: Actor | null,
  input: { scope: AuditScope; filter: AuditFilter },
): Promise<{ csv: string; rows: number }> {
  return withTransaction(database, async (tx) => {
    const user = await authorize(tx, actor, input.scope);
    const { rows } = await selectRows(tx, conditions(user, input.scope, input.filter), undefined, AUDIT_EXPORT_LIMIT);
    const label = await resolveLabels(tx, user, collectIds(rows));
    let csv = csvRow(CSV_HEADER);
    for (const entry of rows.map((row) => toEntry(row, label))) {
      csv += csvRow([
        entry.at.toISOString(),
        entry.label,
        entry.event,
        entry.actor.label,
        entry.sbu ?? "",
        entry.target.label,
        entry.target.id,
        entry.details.map((detail) => `${detail.label}: ${detail.value}`).join("; "),
      ]);
    }
    await writeAuditEvent(tx, {
      organizationId: user.organizationId,
      event: "auditing.exported",
      actor: { type: "user", userId: user.id },
      target: input.scope.type === "sbu" ? { type: "sbu", id: input.scope.sbuId } : { type: "organization", id: user.organizationId },
      details: { rows: rows.length, filters: filtersUsed(input.filter), scope: input.scope.type },
      sbuId: input.scope.type === "sbu" ? input.scope.sbuId : null,
      requestId: actor!.requestId,
    });
    return { csv, rows: rows.length };
  });
}

/** Where the viewer may read the audit log, for links on other screens (D3). */
export async function getAuditAccess(database: Database, actor: Actor | null, input: { spaceId?: string } = {}) {
  return withTransaction(database, async (tx) => {
    const user = await requireUser(tx, actor);
    const sbuIds = await tx.execute<{ id: string }>(sql`select id from ${sbusWith(user, "sbu.view-audit")} as s(id)`);
    // A space's SBU, for a link from a page screen. Only for admins of that SBU, who know it.
    const [space] = input.spaceId
      ? await tx
          .select({ sbuId: spaces.sbuId })
          .from(spaces)
          .where(and(eq(spaces.id, input.spaceId), eq(spaces.organizationId, user.organizationId)))
      : [];
    return {
      organization: user.permissions.has("audit.view"),
      sbuIds: sbuIds.map((row) => row.id).filter(Boolean),
      spaceSbuId: space?.sbuId ?? null,
    };
  });
}
