import { sql } from "drizzle-orm";
import {
  check,
  customType,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

import { REMOVAL_REASONS } from "../../modules/versions/removal-reasons";

import { groups } from "./groups";
import { organizations } from "./organizations";
import { spaces } from "./spaces";
import { users } from "./users";

const id = () => uuid("id").primaryKey().defaultRandom();
const organizationId = () =>
  uuid("organization_id")
    .notNull()
    .references(() => organizations.id);
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

const bytea = customType<{ data: Uint8Array; driverData: Uint8Array }>({
  dataType: () => "bytea",
  toDriver: (value) => Buffer.from(value),
  fromDriver: (value) => new Uint8Array(value),
});

export const pages = pgTable(
  "pages",
  {
    id: id(),
    organizationId: organizationId(),
    spaceId: uuid("space_id")
      .notNull()
      .references(() => spaces.id),
    // In the trash, the parent it had.
    parentId: uuid("parent_id"),
    position: integer("position").notNull(),
    // The published title, or the first title of a page that was never published.
    title: text("title").notNull(),
    slug: text("slug").notNull(),
    ownerUserId: uuid("owner_user_id")
      .notNull()
      .references(() => users.id),
    // Null until first published.
    currentVersion: integer("current_version"),
    copiedFromPageId: uuid("copied_from_page_id").references((): AnyPgColumn => pages.id),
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
    unique("pages_space_unique").on(table.id, table.spaceId),
    foreignKey({
      name: "pages_parent_fk",
      columns: [table.parentId, table.spaceId],
      foreignColumns: [table.id, table.spaceId],
    }),
    uniqueIndex("pages_slug_unique")
      .on(table.spaceId, table.slug)
      .where(sql`${table.trashedAt} is null`),
    check("pages_title_check", sql`length(trim(${table.title})) > 0`),
    check("pages_slug_check", sql`length(${table.slug}) > 0`),
    check("pages_parent_check", sql`${table.parentId} <> ${table.id}`),
    check(
      "pages_trashed_check",
      sql`(${table.trashedAt} is null) = (${table.trashedByUserId} is null)`,
    ),
    index("pages_tree_index").on(table.spaceId, table.parentId, table.position),
    index("pages_trash_index").on(table.trashedAt),
  ],
);

export const pageDrafts = pgTable(
  "page_drafts",
  {
    id: id(),
    organizationId: organizationId(),
    pageId: uuid("page_id")
      .notNull()
      .references(() => pages.id),
    // Discarding or recovering starts a new one, so old copies in browsers can't merge back in.
    generation: integer("generation").notNull().default(1),
    title: text("title").notNull(),
    // Null when the live document isn't valid, so it can't be published.
    content: jsonb("content").$type<unknown>(),
    // The live document (Yjs), written only by the collaboration process. Null until first opened.
    state: bytea("state"),
    stateVersion: integer("state_version").notNull().default(0),
    schemaVersion: integer("schema_version").notNull(),
    // People who changed it since the last publish. Empty means nothing to publish.
    editorUserIds: uuid("editor_user_ids").array().notNull().default(sql`'{}'::uuid[]`),
    version: integer("version").notNull().default(1),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => sql`now()`),
  },
  (table) => [
    unique("page_drafts_page_unique").on(table.pageId),
    check("page_drafts_content_check", sql`num_nonnulls(${table.content}, ${table.state}) > 0`),
    check("page_drafts_generation_check", sql`${table.generation} > 0`),
  ],
);

/** Replaced drafts, recoverable for 30 days. */
export const discardedDrafts = pgTable(
  "discarded_drafts",
  {
    id: id(),
    organizationId: organizationId(),
    pageId: uuid("page_id")
      .notNull()
      .references(() => pages.id),
    generation: integer("generation").notNull(),
    title: text("title").notNull(),
    content: jsonb("content").$type<unknown>(),
    state: bytea("state"),
    stateVersion: integer("state_version").notNull(),
    schemaVersion: integer("schema_version").notNull(),
    // Empty when nothing would have been lost, so it isn't listed.
    editorUserIds: uuid("editor_user_ids").array().notNull(),
    discardedByUserId: uuid("discarded_by_user_id")
      .notNull()
      .references(() => users.id),
    discardedAt: timestamp("discarded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("discarded_drafts_generation_unique").on(table.pageId, table.generation),
    index("discarded_drafts_discarded_index").on(table.discardedAt),
  ],
);

/**
 * Append-only: triggers refuse changes, apart from deletion when a page is purged, or of a version
 * that isn't current once its removal is recorded.
 */
export const pageVersions = pgTable(
  "page_versions",
  {
    id: id(),
    organizationId: organizationId(),
    pageId: uuid("page_id")
      .notNull()
      .references(() => pages.id),
    number: integer("number").notNull(),
    title: text("title").notNull(),
    content: jsonb("content").$type<unknown>().notNull(),
    schemaVersion: integer("schema_version").notNull(),
    publishedByUserId: uuid("published_by_user_id")
      .notNull()
      .references(() => users.id),
    contributorUserIds: uuid("contributor_user_ids").array().notNull(),
    note: text("note"),
    // The number of the version whose content this is, when restored.
    restoredFrom: integer("restored_from"),
    createdAt: createdAt(),
  },
  (table) => [
    unique("page_versions_number_unique").on(table.pageId, table.number),
    check("page_versions_number_check", sql`${table.number} > 0`),
    check(
      "page_versions_restored_check",
      sql`${table.restoredFrom} > 0 and ${table.restoredFrom} < ${table.number}`,
    ),
  ],
);

/** What remains of a removed version (5.5). Append-only, apart from deletion when a page is purged. */
export const removedPageVersions = pgTable(
  "removed_page_versions",
  {
    id: id(),
    organizationId: organizationId(),
    pageId: uuid("page_id")
      .notNull()
      .references(() => pages.id),
    number: integer("number").notNull(),
    publishedByUserId: uuid("published_by_user_id")
      .notNull()
      .references(() => users.id),
    publishedAt: timestamp("published_at", { withTimezone: true }).notNull(),
    removedByUserId: uuid("removed_by_user_id")
      .notNull()
      .references(() => users.id),
    removedAt: timestamp("removed_at", { withTimezone: true }).notNull().defaultNow(),
    reason: text("reason", { enum: REMOVAL_REASONS }).notNull(),
    // Only for space admins who can view the page. Never audited.
    note: text("note"),
  },
  (table) => [
    unique("removed_page_versions_number_unique").on(table.pageId, table.number),
    check("removed_page_versions_number_check", sql`${table.number} > 0`),
    check(
      "removed_page_versions_reason_check",
      sql`${table.reason} in ('personal-data', 'credential', 'confidential', 'legal', 'other')`,
    ),
  ],
);

/** Old slugs, which redirect until another page takes them. */
export const pageSlugs = pgTable(
  "page_slugs",
  {
    id: id(),
    organizationId: organizationId(),
    spaceId: uuid("space_id")
      .notNull()
      .references(() => spaces.id),
    slug: text("slug").notNull(),
    pageId: uuid("page_id")
      .notNull()
      .references(() => pages.id),
    createdAt: createdAt(),
  },
  (table) => [
    unique("page_slugs_unique").on(table.spaceId, table.slug),
    index("page_slugs_page_index").on(table.pageId),
  ],
);

/** A person must be in every view restriction of a page and its ancestors. */
export const pageRestrictions = pgTable(
  "page_restrictions",
  {
    id: id(),
    organizationId: organizationId(),
    pageId: uuid("page_id")
      .notNull()
      .references(() => pages.id),
    kind: text("kind", { enum: ["view", "edit"] }).notNull(),
    // Kept ones came from a deleted parent or a copied page.
    source: text("source", { enum: ["own", "kept"] }).notNull(),
    setByUserId: uuid("set_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("page_restrictions_own_unique")
      .on(table.pageId, table.kind)
      .where(sql`${table.source} = 'own'`),
    check("page_restrictions_kind_check", sql`${table.kind} in ('view', 'edit')`),
    check("page_restrictions_source_check", sql`${table.source} in ('own', 'kept')`),
    check(
      "page_restrictions_kept_check",
      sql`${table.source} = 'own' or ${table.kind} = 'view'`,
    ),
    index("page_restrictions_page_index").on(table.pageId),
  ],
);

export const pageRestrictionMembers = pgTable(
  "page_restriction_members",
  {
    id: id(),
    organizationId: organizationId(),
    restrictionId: uuid("restriction_id")
      .notNull()
      .references(() => pageRestrictions.id),
    userId: uuid("user_id").references(() => users.id),
    groupId: uuid("group_id").references(() => groups.id),
  },
  (table) => [
    unique("page_restriction_members_unique")
      .on(table.restrictionId, table.userId, table.groupId)
      .nullsNotDistinct(),
    check(
      "page_restriction_members_check",
      sql`num_nonnulls(${table.userId}, ${table.groupId}) = 1`,
    ),
    index("page_restriction_members_user_index").on(table.userId),
    index("page_restriction_members_group_index").on(table.groupId),
  ],
);

export const accessRequests = pgTable(
  "access_requests",
  {
    id: id(),
    organizationId: organizationId(),
    pageId: uuid("page_id")
      .notNull()
      .references(() => pages.id),
    requesterUserId: uuid("requester_user_id")
      .notNull()
      .references(() => users.id),
    // Someone who shared the page with them asked (9.1).
    askedByUserId: uuid("asked_by_user_id").references(() => users.id),
    note: text("note").notNull(),
    status: text("status", { enum: ["open", "dismissed"] })
      .notNull()
      .default("open"),
    createdAt: createdAt(),
    closedByUserId: uuid("closed_by_user_id").references(() => users.id),
  },
  (table) => [
    uniqueIndex("access_requests_open_unique")
      .on(table.pageId, table.requesterUserId)
      .where(sql`${table.status} = 'open'`),
    check("access_requests_status_check", sql`${table.status} in ('open', 'dismissed')`),
    check(
      "access_requests_closed_check",
      sql`(${table.status} = 'dismissed') = (${table.closedByUserId} is not null)`,
    ),
    check(
      "access_requests_asked_check",
      sql`${table.askedByUserId} <> ${table.requesterUserId}`,
    ),
    index("access_requests_requester_index").on(table.requesterUserId),
    index("access_requests_asked_index").on(table.askedByUserId),
  ],
);
