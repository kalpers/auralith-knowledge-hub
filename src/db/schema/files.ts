import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { organizations } from "./organizations";
import { pages } from "./pages";
import { users } from "./users";

const id = () => uuid("id").primaryKey().defaultRandom();
const organizationId = () =>
  uuid("organization_id")
    .notNull()
    .references(() => organizations.id);
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

/**
 * Bytes in storage, under a random key. Made before they are written, so nothing is stored that
 * isn't known here. Several file versions can share one.
 */
export const storedObjects = pgTable(
  "stored_objects",
  {
    id: id(),
    organizationId: organizationId(),
    key: uuid("key").notNull().defaultRandom(),
    // Null until all of it is stored.
    size: bigint("size", { mode: "number" }),
    kind: text("kind"),
    checksum: text("checksum"),
    width: integer("width"),
    height: integer("height"),
    scan: text("scan", { enum: ["none", "clean"] })
      .notNull()
      .default("none"),
    uploadedByUserId: uuid("uploaded_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (table) => [
    unique("stored_objects_key_unique").on(table.key),
    check(
      "stored_objects_complete_check",
      sql`num_nonnulls(${table.size}, ${table.kind}, ${table.checksum}) in (0, 3)`,
    ),
    check("stored_objects_size_check", sql`${table.size} >= 0`),
    check("stored_objects_scan_check", sql`${table.scan} in ('none', 'clean')`),
    index("stored_objects_created_index").on(table.createdAt),
  ],
);

export const files = pgTable(
  "files",
  {
    id: id(),
    organizationId: organizationId(),
    pageId: uuid("page_id")
      .notNull()
      .references(() => pages.id),
    name: text("name").notNull(),
    // The name as compared, without regard to case.
    nameKey: text("name_key").notNull(),
    newestVersion: integer("newest_version").notNull().default(1),
    trashedAt: timestamp("trashed_at", { withTimezone: true }),
    trashedByUserId: uuid("trashed_by_user_id").references(() => users.id),
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => sql`now()`),
  },
  (table) => [
    uniqueIndex("files_name_unique")
      .on(table.pageId, table.nameKey)
      .where(sql`${table.trashedAt} is null`),
    check(
      "files_name_check",
      sql`length(${table.name}) > 0 and length(${table.nameKey}) > 0`,
    ),
    check(
      "files_trashed_check",
      sql`(${table.trashedAt} is null) = (${table.trashedByUserId} is null)`,
    ),
    index("files_page_index").on(table.pageId),
    index("files_trash_index").on(table.trashedAt),
  ],
);

/**
 * Append-only: triggers refuse changes, apart from becoming visible to readers, and deletion when
 * the file is purged, or with the only page version that used it.
 */
export const fileVersions = pgTable(
  "file_versions",
  {
    id: id(),
    organizationId: organizationId(),
    fileId: uuid("file_id")
      .notNull()
      .references(() => files.id),
    number: integer("number").notNull(),
    storedObjectId: uuid("stored_object_id")
      .notNull()
      .references(() => storedObjects.id),
    // Until then only people who can edit the page see it.
    visibleToReaders: boolean("visible_to_readers").notNull(),
    // Unknown for those added before this was recorded.
    addedIn: text("added_in", { enum: ["list", "editor"] }),
    uploadedByUserId: uuid("uploaded_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (table) => [
    unique("file_versions_number_unique").on(table.fileId, table.number),
    check("file_versions_number_check", sql`${table.number} > 0`),
    check("file_versions_added_check", sql`${table.addedIn} in ('list', 'editor')`),
    index("file_versions_object_index").on(table.storedObjectId),
  ],
);
