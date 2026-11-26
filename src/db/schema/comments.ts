import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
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
 * A page comment and its replies, or an inline thread. Who may read it is decided in
 * `modules/comments/visible.ts`, never here.
 */
export const commentThreads = pgTable(
  "comment_threads",
  {
    id: id(),
    organizationId: organizationId(),
    pageId: uuid("page_id")
      .notNull()
      .references(() => pages.id),
    kind: text("kind", { enum: ["page", "inline"] }).notNull(),
    // Inline threads only: started in the editor, or on a published version by a reader.
    startedOn: text("started_on", { enum: ["draft", "version"] }),
    // Started on a version: where, until the draft holds its mark (C1).
    anchorVersion: integer("anchor_version"),
    anchorBlock: integer("anchor_block"),
    anchorFrom: integer("anchor_from"),
    anchorTo: integer("anchor_to"),
    // The text it was started on, shown to editors when the draft lacks the mark.
    draftQuote: text("draft_quote"),
    // Text from a published version only, for readers (C2).
    publishedQuote: text("published_quote"),
    // The newest version holding its mark.
    markedVersion: integer("marked_version"),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolvedByUserId: uuid("resolved_by_user_id").references(() => users.id),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (table) => [
    check("comment_threads_kind_check", sql`${table.kind} in ('page', 'inline')`),
    check(
      "comment_threads_started_check",
      sql`case when ${table.kind} = 'page' then ${table.startedOn} is null else ${table.startedOn} in ('draft', 'version') end`,
    ),
    check(
      "comment_threads_anchor_check",
      sql`num_nonnulls(${table.anchorVersion}, ${table.anchorBlock}, ${table.anchorFrom}, ${table.anchorTo}) = case when ${table.startedOn} = 'version' then 4 else 0 end`,
    ),
    check(
      "comment_threads_range_check",
      sql`${table.anchorFrom} >= 0 and ${table.anchorTo} > ${table.anchorFrom} and ${table.anchorBlock} >= 0`,
    ),
    check(
      "comment_threads_resolved_check",
      sql`(${table.resolvedAt} is null) = (${table.resolvedByUserId} is null) and (${table.resolvedAt} is null or ${table.kind} = 'inline')`,
    ),
    check(
      "comment_threads_quote_check",
      sql`(${table.draftQuote} is null or ${table.kind} = 'inline') and (${table.publishedQuote} is null or ${table.kind} = 'inline')`,
    ),
    index("comment_threads_page_index").on(table.pageId),
  ],
);

/** Deleting one clears its text and keeps the row, so replies stay in place (6.5). */
export const comments = pgTable(
  "comments",
  {
    id: id(),
    organizationId: organizationId(),
    threadId: uuid("thread_id")
      .notNull()
      .references(() => commentThreads.id),
    pageId: uuid("page_id")
      .notNull()
      .references(() => pages.id),
    authorUserId: uuid("author_user_id")
      .notNull()
      .references(() => users.id),
    body: jsonb("body").$type<unknown>(),
    schemaVersion: integer("schema_version").notNull(),
    editedAt: timestamp("edited_at", { withTimezone: true }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    deletedByUserId: uuid("deleted_by_user_id").references(() => users.id),
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
  },
  (table) => [
    check(
      "comments_deleted_check",
      sql`(${table.deletedAt} is null) = (${table.deletedByUserId} is null) and (${table.deletedAt} is null) = (${table.body} is not null)`,
    ),
    index("comments_thread_index").on(table.threadId, table.createdAt),
    index("comments_page_index").on(table.pageId),
    index("comments_author_index").on(table.authorUserId),
  ],
);

/** On a page, or on one of its comments. Each person adds each emoji once. */
export const reactions = pgTable(
  "reactions",
  {
    id: id(),
    organizationId: organizationId(),
    pageId: uuid("page_id")
      .notNull()
      .references(() => pages.id),
    commentId: uuid("comment_id").references(() => comments.id),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    emoji: text("emoji").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    unique("reactions_unique")
      .on(table.pageId, table.commentId, table.userId, table.emoji)
      .nullsNotDistinct(),
    check("reactions_emoji_check", sql`length(${table.emoji}) between 1 and 32`),
    index("reactions_comment_index").on(table.commentId),
    index("reactions_user_index").on(table.userId),
  ],
);
