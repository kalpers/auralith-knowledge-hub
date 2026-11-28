import { sql } from "drizzle-orm";
import { check, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

import { organizations } from "./organizations";
import { sbus } from "./sbus";
import { spaces } from "./spaces";
import { users } from "./users";

export const SPACE_REQUEST_KINDS = ["move", "copy"] as const;
export const SPACE_REQUEST_STATUSES = [
  "waiting-target",
  "waiting-organization",
  "done",
  "declined",
  "cancelled",
] as const;

/**
 * Asking to move a space to another SBU (1.6), or to copy it into one (1.10). Who may take each
 * step is decided by the spaces module through the permissions module, never here.
 */
export const spaceRequests = pgTable(
  "space_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id),
    kind: text("kind", { enum: SPACE_REQUEST_KINDS }).notNull(),
    spaceId: uuid("space_id")
      .notNull()
      .references(() => spaces.id),
    // Null for a copy of a personal space.
    fromSbuId: uuid("from_sbu_id").references(() => sbus.id),
    toSbuId: uuid("to_sbu_id")
      .notNull()
      .references(() => sbus.id),
    // The space's name in the target SBU. Never audited.
    name: text("name").notNull(),
    status: text("status", { enum: SPACE_REQUEST_STATUSES }).notNull(),
    requestedByUserId: uuid("requested_by_user_id")
      .notNull()
      .references(() => users.id),
    requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
    // An admin of the target SBU who approved a move.
    approvedByUserId: uuid("approved_by_user_id").references(() => users.id),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    // Who carried it out, declined or cancelled it.
    closedByUserId: uuid("closed_by_user_id").references(() => users.id),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    // The new space a copy made.
    copySpaceId: uuid("copy_space_id").references(() => spaces.id),
    version: integer("version").notNull().default(1),
  },
  (table) => [
    check("space_requests_kind_check", sql`${table.kind} in ('move', 'copy')`),
    check(
      "space_requests_status_check",
      sql`${table.status} in ('waiting-target', 'waiting-organization', 'done', 'declined', 'cancelled') and (${table.kind} = 'move' or ${table.status} <> 'waiting-organization')`,
    ),
    check("space_requests_name_check", sql`char_length(trim(${table.name})) between 1 and 100`),
    check(
      "space_requests_move_check",
      sql`${table.kind} = 'copy' or (${table.fromSbuId} is not null and ${table.fromSbuId} <> ${table.toSbuId})`,
    ),
    check(
      "space_requests_approved_check",
      sql`(${table.approvedByUserId} is null) = (${table.approvedAt} is null)`,
    ),
    check(
      "space_requests_closed_check",
      sql`(${table.status} in ('done', 'declined', 'cancelled')) = (${table.closedAt} is not null) and (${table.closedAt} is null) = (${table.closedByUserId} is null)`,
    ),
    check(
      "space_requests_copy_check",
      sql`${table.copySpaceId} is null or (${table.kind} = 'copy' and ${table.status} = 'done')`,
    ),
    // One open move at a time per space.
    uniqueIndex("space_requests_open_move_unique")
      .on(table.spaceId)
      .where(sql`${table.kind} = 'move' and ${table.status} in ('waiting-target', 'waiting-organization')`),
    index("space_requests_space_index").on(table.spaceId),
    index("space_requests_to_sbu_index").on(table.toSbuId, table.status),
    index("space_requests_from_sbu_index").on(table.fromSbuId, table.status),
  ],
);
