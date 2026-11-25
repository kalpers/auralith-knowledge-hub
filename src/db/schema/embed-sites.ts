import { sql } from "drizzle-orm";
import { boolean, check, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";

import { organizations } from "./organizations";
import { users } from "./users";

/** Sites whose content pages may embed (3.6). */
export const embedSites = pgTable(
  "embed_sites",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id),
    host: text("host").notNull(),
    subdomains: boolean("subdomains").notNull(),
    addedByUserId: uuid("added_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("embed_sites_host_unique").on(table.organizationId, table.host),
    check("embed_sites_host_check", sql`${table.host} = lower(${table.host}) and length(${table.host}) > 0`),
  ],
);
