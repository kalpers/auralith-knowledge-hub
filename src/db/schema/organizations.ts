import { sql } from "drizzle-orm";
import { boolean, check, integer, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";

export const organizations = pgTable(
  "organizations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Always true and unique, so an installation holds one organization.
    singleton: boolean("singleton").notNull().default(true),
    name: text("name").notNull(),
    requireTwoStep: boolean("require_two_step").notNull().default(false),
    // The largest upload (7.2).
    maxFileMegabytes: integer("max_file_megabytes").notNull().default(100),
    // English word matching, or exact words for any other language (8.6).
    searchLanguage: text("search_language", { enum: ["english", "simple"] })
      .notNull()
      .default("english"),
    // Starter templates organization admins have hidden (11.2, Phase 12 D18).
    hiddenStarterTemplates: text("hidden_starter_templates")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    // Days pages and files stay in trash before they are purged (2.13, Phase 17 D8).
    trashDays: integer("trash_days").notNull().default(90),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => sql`now()`),
  },
  (table) => [
    unique("organizations_singleton_unique").on(table.singleton),
    check("organizations_singleton_check", sql`${table.singleton}`),
    check("organizations_max_file_check", sql`${table.maxFileMegabytes} between 1 and 500`),
    check("organizations_name_check", sql`length(trim(${table.name})) > 0`),
    check("organizations_trash_days_check", sql`${table.trashDays} between 30 and 365`),
    check(
      "organizations_search_language_check",
      sql`${table.searchLanguage} in ('english', 'simple')`,
    ),
  ],
);
