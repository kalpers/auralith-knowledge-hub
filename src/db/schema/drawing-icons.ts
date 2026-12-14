import { sql } from "drizzle-orm";
import { check, index, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

import { organizations } from "./organizations";
import { users } from "./users";

/**
 * Icon packs an organization admin uploaded for drawings (3.12, Phase 22 D5 to D12). Shared by the
 * whole organization; not page content, so not versions. A retired pack is hidden from the palette
 * while drawings keep showing its icons.
 */
export const drawingIconPacks = pgTable(
  "drawing_icon_packs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id),
    name: text("name").notNull(),
    /** Where the icons came from and on what terms, as the admin wrote it (D12). */
    sourceNote: text("source_note").notNull(),
    retiredAt: timestamp("retired_at", { withTimezone: true }),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => sql`now()`),
  },
  (table) => [
    check("drawing_icon_packs_name_check", sql`char_length(${table.name}) between 1 and 100`),
    check("drawing_icon_packs_source_note_check", sql`char_length(${table.sourceNote}) between 1 and 500`),
    uniqueIndex("drawing_icon_packs_name_unique").on(table.organizationId, sql`lower(${table.name})`),
  ],
);

/** One uploaded icon: a checked tree of SVG shapes, never SVG text (D8). */
export const drawingIcons = pgTable(
  "drawing_icons",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    packId: uuid("pack_id")
      .notNull()
      .references(() => drawingIconPacks.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id),
    name: text("name").notNull(),
    category: text("category").notNull().default(""),
    tree: jsonb("tree").$type<unknown>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("drawing_icons_name_check", sql`char_length(${table.name}) between 1 and 100`),
    check("drawing_icons_category_check", sql`char_length(${table.category}) <= 100`),
    uniqueIndex("drawing_icons_name_unique").on(table.packId, sql`lower(${table.category})`, sql`lower(${table.name})`),
    index("drawing_icons_organization_index").on(table.organizationId),
  ],
);
