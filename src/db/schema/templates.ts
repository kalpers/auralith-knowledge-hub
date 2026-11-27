import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { organizations } from "./organizations";
import { sbus } from "./sbus";
import { spaces } from "./spaces";
import { users } from "./users";

/**
 * Page templates for the organization, an SBU or a space (11.1). A new page is a copy, so nothing
 * refers back to a template (11.3). Not versions, so they can change and be deleted. Who may use or
 * manage one is decided by the templates module through the permissions module, never here.
 */
export const templates = pgTable(
  "templates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id),
    scope: text("scope", { enum: ["organization", "sbu", "space"] }).notNull(),
    sbuId: uuid("sbu_id").references(() => sbus.id),
    spaceId: uuid("space_id").references(() => spaces.id),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    content: jsonb("content").$type<unknown>().notNull(),
    schemaVersion: integer("schema_version").notNull(),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    updatedByUserId: uuid("updated_by_user_id")
      .notNull()
      .references(() => users.id),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => sql`now()`),
  },
  (table) => [
    check("templates_scope_check", sql`${table.scope} in ('organization', 'sbu', 'space')`),
    check(
      "templates_target_check",
      sql`case ${table.scope} when 'organization' then num_nonnulls(${table.sbuId}, ${table.spaceId}) = 0 when 'sbu' then ${table.sbuId} is not null and ${table.spaceId} is null else ${table.spaceId} is not null and ${table.sbuId} is null end`,
    ),
    check("templates_name_check", sql`char_length(${table.name}) between 1 and 100`),
    check("templates_description_check", sql`char_length(${table.description}) <= 300`),
    // Names are unique in each scope, whatever their case (D21).
    uniqueIndex("templates_name_unique").on(
      sql`coalesce(${table.spaceId}, ${table.sbuId}, ${table.organizationId})`,
      sql`lower(${table.name})`,
    ),
    index("templates_sbu_index").on(table.sbuId),
    index("templates_space_index").on(table.spaceId),
  ],
);
