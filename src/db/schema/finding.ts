import { sql } from "drizzle-orm";
import {
  check,
  customType,
  index,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { comments } from "./comments";
import { files } from "./files";
import { organizations } from "./organizations";
import { pages } from "./pages";
import { spaces } from "./spaces";
import { users } from "./users";

const id = () => uuid("id").primaryKey().defaultRandom();
const organizationId = () =>
  uuid("organization_id")
    .notNull()
    .references(() => organizations.id);
const userId = () =>
  uuid("user_id")
    .notNull()
    .references(() => users.id);
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

const tsvector = customType<{ data: string }>({ dataType: () => "tsvector" });

/**
 * What search finds: a published page, a comment or a filename. Published text only, never the
 * draft. Who may see each is decided when searching, by the page engine and the comment and file
 * rules (D3), never here.
 */
export const searchEntries = pgTable(
  "search_entries",
  {
    id: id(),
    organizationId: organizationId(),
    kind: text("kind", { enum: ["page", "comment", "file"] }).notNull(),
    pageId: uuid("page_id")
      .notNull()
      .references(() => pages.id),
    commentId: uuid("comment_id").references(() => comments.id),
    fileId: uuid("file_id").references(() => files.id),
    // The page title or the filename. None for a comment.
    title: text("title").notNull().default(""),
    body: text("body").notNull().default(""),
    labelText: text("label_text").notNull().default(""),
    // The people whose names the text holds, so it is rebuilt when a name changes.
    namedUserIds: uuid("named_user_ids").array().notNull().default(sql`'{}'::uuid[]`),
    // Publishers and contributors of a page's versions, or a comment's writer. Files are checked
    // when searching.
    authorUserIds: uuid("author_user_ids").array().notNull().default(sql`'{}'::uuid[]`),
    changedAt: timestamp("changed_at", { withTimezone: true }).notNull(),
    vector: tsvector("vector").notNull(),
  },
  (table) => [
    unique("search_entries_item_unique")
      .on(table.kind, table.pageId, table.commentId, table.fileId)
      .nullsNotDistinct(),
    check("search_entries_kind_check", sql`${table.kind} in ('page', 'comment', 'file')`),
    check(
      "search_entries_target_check",
      sql`case ${table.kind} when 'page' then num_nonnulls(${table.commentId}, ${table.fileId}) = 0 when 'comment' then ${table.commentId} is not null and ${table.fileId} is null else ${table.fileId} is not null and ${table.commentId} is null end`,
    ),
    index("search_entries_vector_index").using("gin", table.vector),
    index("search_entries_page_index").on(table.pageId),
    index("search_entries_comment_index").on(table.commentId),
    index("search_entries_file_index").on(table.fileId),
    index("search_entries_named_index").using("gin", table.namedUserIds),
  ],
);

/** Shared by the whole organization (8.5). Kept once made. */
export const labels = pgTable(
  "labels",
  {
    id: id(),
    organizationId: organizationId(),
    name: text("name").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    unique("labels_name_unique").on(table.organizationId, table.name),
    check("labels_name_check", sql`length(${table.name}) between 1 and 50`),
  ],
);

export const pageLabels = pgTable(
  "page_labels",
  {
    id: id(),
    organizationId: organizationId(),
    pageId: uuid("page_id")
      .notNull()
      .references(() => pages.id),
    labelId: uuid("label_id")
      .notNull()
      .references(() => labels.id),
    addedByUserId: uuid("added_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (table) => [
    unique("page_labels_unique").on(table.pageId, table.labelId),
    index("page_labels_label_index").on(table.labelId),
  ],
);

/** Private to the person (8.5). */
export const favorites = pgTable(
  "favorites",
  {
    id: id(),
    organizationId: organizationId(),
    userId: userId(),
    pageId: uuid("page_id").references(() => pages.id),
    spaceId: uuid("space_id").references(() => spaces.id),
    createdAt: createdAt(),
  },
  (table) => [
    unique("favorites_unique").on(table.userId, table.pageId, table.spaceId).nullsNotDistinct(),
    check("favorites_target_check", sql`num_nonnulls(${table.pageId}, ${table.spaceId}) = 1`),
    index("favorites_user_index").on(table.userId, table.createdAt),
    index("favorites_page_index").on(table.pageId),
    index("favorites_space_index").on(table.spaceId),
  ],
);

/** Private to the person. The newest are kept. */
export const recentItems = pgTable(
  "recent_items",
  {
    id: id(),
    organizationId: organizationId(),
    userId: userId(),
    pageId: uuid("page_id").references(() => pages.id),
    spaceId: uuid("space_id").references(() => spaces.id),
    openedAt: timestamp("opened_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("recent_items_unique").on(table.userId, table.pageId, table.spaceId).nullsNotDistinct(),
    check("recent_items_target_check", sql`num_nonnulls(${table.pageId}, ${table.spaceId}) = 1`),
    index("recent_items_user_index").on(table.userId, table.openedAt),
    index("recent_items_page_index").on(table.pageId),
    index("recent_items_space_index").on(table.spaceId),
  ],
);
