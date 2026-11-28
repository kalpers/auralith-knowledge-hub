import { sql } from "drizzle-orm";
import { boolean, check, index, integer, pgTable, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";

import { groups } from "./groups";
import { organizations } from "./organizations";
import { sbus } from "./sbus";
import { users } from "./users";

export const spaces = pgTable(
  "spaces",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id),
    type: text("type", { enum: ["sbu", "personal"] }).notNull(),
    sbuId: uuid("sbu_id").references(() => sbus.id),
    ownerUserId: uuid("owner_user_id").references(() => users.id),
    // Null for a personal space, which is named after its owner.
    name: text("name"),
    description: text("description").notNull().default(""),
    // A deleting space gives nobody anything while the worker removes it (Phase 14 D4).
    status: text("status", { enum: ["active", "archived", "deleting"] }).notNull().default("active"),
    // When and by whom it was last archived, kept while it is deleted. Null for a space archived
    // before Phase 14, or by the system.
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    archivedByUserId: uuid("archived_by_user_id").references(() => users.id),
    deletionRequestedAt: timestamp("deletion_requested_at", { withTimezone: true }),
    deletionRequestedByUserId: uuid("deletion_requested_by_user_id").references(() => users.id),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => sql`now()`),
  },
  (table) => [
    unique("spaces_owner_unique").on(table.ownerUserId),
    uniqueIndex("spaces_sbu_name_unique").on(table.sbuId, sql`lower(${table.name})`),
    check("spaces_type_check", sql`${table.type} in ('sbu', 'personal')`),
    check("spaces_status_check", sql`${table.status} in ('active', 'archived', 'deleting')`),
    check(
      "spaces_archived_check",
      sql`(${table.status} <> 'active' or ${table.archivedAt} is null) and (${table.archivedAt} is not null or ${table.archivedByUserId} is null)`,
    ),
    check(
      "spaces_deletion_check",
      sql`(${table.status} = 'deleting') = (${table.deletionRequestedAt} is not null) and (${table.deletionRequestedAt} is null) = (${table.deletionRequestedByUserId} is null)`,
    ),
    check(
      "spaces_owner_check",
      sql`(${table.type} = 'sbu') = (${table.sbuId} is not null) and (${table.type} = 'sbu') = (${table.name} is not null) and (${table.type} = 'personal') = (${table.ownerUserId} is not null)`,
    ),
    check("spaces_name_check", sql`${table.name} is null or length(trim(${table.name})) > 0`),
  ],
);

export const spaceGrants = pgTable(
  "space_grants",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id),
    spaceId: uuid("space_id")
      .notNull()
      .references(() => spaces.id),
    userId: uuid("user_id").references(() => users.id),
    groupId: uuid("group_id").references(() => groups.id),
    sbuId: uuid("sbu_id").references(() => sbus.id),
    everyone: boolean("everyone").notNull().default(false),
    permission: text("permission", {
      enum: [
        "space.view",
        "space.comment",
        "space.edit",
        "space.delete",
        "space.export",
        "space.administer",
      ],
    }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("space_grants_unique")
      .on(
        table.spaceId,
        table.userId,
        table.groupId,
        table.sbuId,
        table.everyone,
        table.permission,
      )
      .nullsNotDistinct(),
    check(
      "space_grants_principal_check",
      sql`num_nonnulls(${table.userId}, ${table.groupId}, ${table.sbuId}) + ${table.everyone}::int = 1`,
    ),
    check(
      "space_grants_everyone_check",
      sql`not ${table.everyone} or ${table.permission} = 'space.view'`,
    ),
    check(
      "space_grants_permission_check",
      sql`${table.permission} in ('space.view', 'space.comment', 'space.edit', 'space.delete', 'space.export', 'space.administer')`,
    ),
    index("space_grants_user_index").on(table.userId),
    index("space_grants_group_index").on(table.groupId),
    index("space_grants_sbu_index").on(table.sbuId),
  ],
);
