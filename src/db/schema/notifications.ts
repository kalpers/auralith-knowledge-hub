import { sql } from "drizzle-orm";
import {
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

import { DEFAULT_EMAIL, NOTIFICATION_KINDS } from "../../modules/notifications/notification-kinds";

import { comments } from "./comments";
import { organizations } from "./organizations";
import { accessRequests, pages } from "./pages";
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

/** Shown only while the person may see what they are about. Kept for 90 days. */
export const notifications = pgTable(
  "notifications",
  {
    id: id(),
    organizationId: organizationId(),
    userId: userId(),
    kind: text("kind", { enum: NOTIFICATION_KINDS }).notNull(),
    pageId: uuid("page_id")
      .notNull()
      .references(() => pages.id),
    // Who caused it.
    actorUserId: uuid("actor_user_id")
      .notNull()
      .references(() => users.id),
    accessRequestId: uuid("access_request_id").references(() => accessRequests.id),
    // The comment it is about, for replies, comments and mentions in comments.
    commentId: uuid("comment_id").references(() => comments.id),
    // One person's repeated publishes share a notice (9.5).
    firstVersion: integer("first_version"),
    lastVersion: integer("last_version"),
    note: text("note"),
    // The outbox event it came from, so a repeat makes no second one.
    sourceEventId: uuid("source_event_id"),
    readAt: timestamp("read_at", { withTimezone: true }),
    // Set while an email waits to be sent.
    emailDueAt: timestamp("email_due_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "notifications_kind_check",
      sql`${table.kind} in ('mention', 'task', 'share', 'published', 'access_requested', 'restriction_removed', 'reply', 'comment', 'verification_due')`,
    ),
    check(
      "notifications_request_check",
      sql`(${table.kind} = 'access_requested') = (${table.accessRequestId} is not null)`,
    ),
    check(
      "notifications_versions_check",
      sql`num_nonnulls(${table.firstVersion}, ${table.lastVersion}) = case when ${table.kind} in ('task', 'published') or (${table.kind} = 'mention' and ${table.commentId} is null) then 2 else 0 end`,
    ),
    check(
      "notifications_comment_check",
      sql`case when ${table.kind} in ('reply', 'comment') then ${table.commentId} is not null when ${table.kind} = 'mention' then true else ${table.commentId} is null end`,
    ),
    check("notifications_note_check", sql`${table.note} is null or ${table.kind} = 'share'`),
    unique("notifications_source_unique").on(table.userId, table.sourceEventId),
    uniqueIndex("notifications_published_unique")
      .on(table.userId, table.pageId, table.actorUserId)
      .where(sql`${table.kind} = 'published' and ${table.readAt} is null`),
    index("notifications_user_index").on(table.userId, table.updatedAt),
    index("notifications_page_index").on(table.pageId),
    index("notifications_request_index").on(table.accessRequestId),
    index("notifications_comment_index").on(table.commentId),
    index("notifications_updated_index").on(table.updatedAt),
  ],
);

/** Private to the person. Muting a page also silences it in a space they watch. */
export const watches = pgTable(
  "watches",
  {
    id: id(),
    organizationId: organizationId(),
    userId: userId(),
    pageId: uuid("page_id").references(() => pages.id),
    spaceId: uuid("space_id").references(() => spaces.id),
    state: text("state", { enum: ["watching", "muted"] }).notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    unique("watches_unique").on(table.userId, table.pageId, table.spaceId).nullsNotDistinct(),
    check("watches_target_check", sql`num_nonnulls(${table.pageId}, ${table.spaceId}) = 1`),
    check("watches_state_check", sql`${table.state} in ('watching', 'muted')`),
    check("watches_space_check", sql`${table.spaceId} is null or ${table.state} = 'watching'`),
    index("watches_page_index").on(table.pageId),
    index("watches_space_index").on(table.spaceId),
  ],
);

/** Someone without a row has the defaults. */
export const notificationPreferences = pgTable(
  "notification_preferences",
  {
    id: id(),
    organizationId: organizationId(),
    userId: userId(),
    autoWatch: boolean("auto_watch").notNull().default(true),
    emailMention: boolean("email_mention").notNull().default(DEFAULT_EMAIL.mention),
    emailTask: boolean("email_task").notNull().default(DEFAULT_EMAIL.task),
    emailShare: boolean("email_share").notNull().default(DEFAULT_EMAIL.share),
    emailPublished: boolean("email_published").notNull().default(DEFAULT_EMAIL.published),
    emailAccessRequested: boolean("email_access_requested")
      .notNull()
      .default(DEFAULT_EMAIL.access_requested),
    emailRestrictionRemoved: boolean("email_restriction_removed")
      .notNull()
      .default(DEFAULT_EMAIL.restriction_removed),
    emailReply: boolean("email_reply").notNull().default(DEFAULT_EMAIL.reply),
    emailComment: boolean("email_comment").notNull().default(DEFAULT_EMAIL.comment),
    emailVerificationDue: boolean("email_verification_due")
      .notNull()
      .default(DEFAULT_EMAIL.verification_due),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => sql`now()`),
  },
  (table) => [unique("notification_preferences_user_unique").on(table.userId)],
);
