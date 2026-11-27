import { and, arrayContains, desc, eq, isNotNull, isNull, lte, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { Database } from "@/db";
import { pageDrafts, pages, pageVersions, spaces, users, watches } from "@/db/schema";
import { withTransaction, type Transaction } from "@/infrastructure/transactions/with-transaction";
import { pagePath } from "@/modules/pages/page-path";
import { listTasksFor, type ListedTask } from "@/modules/pages/tasks";
import {
  addDays,
  REMINDER_DAYS,
  utcToday,
  verificationState,
  type VerificationState,
} from "@/modules/pages/verification-rules";
import { requireUser, type Actor } from "@/modules/permissions/authorize";
import { pageFilterIn, type PagePermission } from "@/modules/permissions/page-access";
import { listFavorites, listRecent, type ListedItem } from "@/modules/search/personal-lists";

// Every section lists only pages the person can view or edit now, through the page engine (D12).
// Hidden pages are simply absent, with no count.

export const HOME_ITEMS = 10;
export const MORE_ITEMS = 50;
export const WATCHED_DAYS = 30;

export const HOME_SECTIONS = ["tasks", "review", "drafts", "watched", "recent", "favorites"] as const;
export type HomeSection = (typeof HOME_SECTIONS)[number];

export type HomePage = {
  id: string;
  title: string;
  path: string;
  spaceName: string;
  at: Date | null;
  verification: VerificationState | null;
  validUntil: string | null;
  by: string | null;
};

const owner = alias(users, "space_owner");
const publisher = alias(users, "publisher");
const spaceName = sql<string>`coalesce(${spaces.name}, ${owner.name} || ' (personal space)')`;

/** The spaces holding these pages, so access is worked out in no others. */
async function spacesOf(tx: Transaction, where: SQL, from: "pages" | "drafts" = "pages"): Promise<string[]> {
  const query =
    from === "drafts"
      ? tx.selectDistinct({ id: pages.spaceId }).from(pageDrafts).innerJoin(pages, eq(pages.id, pageDrafts.pageId))
      : tx.selectDistinct({ id: pages.spaceId }).from(pages);
  return (await query.where(and(where, isNull(pages.trashedAt)))).map(({ id }) => id);
}

function shown(
  rows: {
    id: string;
    title: string;
    slug: string;
    spaceId: string;
    spaceName: string;
    at: Date | null;
    verificationStatus: "verified" | "outdated" | null;
    validUntil: string | null;
    by?: string | null;
  }[],
): HomePage[] {
  const today = utcToday();
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    path: pagePath(row),
    spaceName: row.spaceName,
    // Raw SQL gives text, columns give dates.
    at: row.at === null ? null : new Date(row.at),
    verification: verificationState(row, today),
    validUntil: row.validUntil,
    by: row.by ?? null,
  }));
}

async function pageRows(
  tx: Transaction,
  userId: string,
  where: SQL,
  permission: PagePermission,
  options: { limit: number; orderBy: SQL[]; at: SQL<Date | null>; drafts?: boolean },
) {
  const spaceIds = await spacesOf(tx, where, options.drafts ? "drafts" : "pages");
  if (spaceIds.length === 0) return [];
  const base = tx
    .select({
      id: pages.id,
      title: pages.title,
      slug: pages.slug,
      spaceId: pages.spaceId,
      spaceName,
      at: options.at,
      verificationStatus: pages.verificationStatus,
      validUntil: pages.validUntil,
    })
    .from(pages)
    .innerJoin(spaces, eq(spaces.id, pages.spaceId))
    .leftJoin(owner, eq(owner.id, spaces.ownerUserId));
  const joined = options.drafts ? base.innerJoin(pageDrafts, eq(pageDrafts.pageId, pages.id)) : base;
  return joined
    .where(and(where, isNull(pages.trashedAt), pageFilterIn(userId, permission, spaceIds)))
    .orderBy(...options.orderBy)
    .limit(options.limit);
}

/** Pages I own that need review or are due within 14 days, which I can still edit (D11). */
async function awaitingReview(tx: Transaction, userId: string, limit: number): Promise<HomePage[]> {
  const where = and(
    eq(pages.ownerUserId, userId),
    eq(pages.verificationStatus, "verified"),
    lte(pages.validUntil, addDays(utcToday(), REMINDER_DAYS)),
  )!;
  const rows = await pageRows(tx, userId, where, "page.edit", {
    limit,
    orderBy: [sql`${pages.validUntil} asc`, sql`${pages.id}`],
    at: sql<Date | null>`${pages.verificationChangedAt}`,
  });
  return shown(rows);
}

/** Drafts I changed since the last publish, on pages I can still edit (D11). */
async function myDrafts(tx: Transaction, userId: string, limit: number): Promise<HomePage[]> {
  const where = arrayContains(pageDrafts.editorUserIds, [userId]);
  const rows = await pageRows(tx, userId, where, "page.edit", {
    limit,
    drafts: true,
    orderBy: [desc(pageDrafts.updatedAt), desc(pages.id)],
    at: sql<Date | null>`${pageDrafts.updatedAt}`,
  });
  return shown(rows);
}

/**
 * Pages published in the last 30 days, not by me, among pages and spaces I watch. A page I muted
 * isn't listed, as it isn't notified (D11).
 */
async function watchedUpdates(tx: Transaction, userId: string, limit: number): Promise<HomePage[]> {
  const watched = sql`(
    exists (select 1 from ${watches} w where w.user_id = ${userId} and w.page_id = ${pages.id} and w.state = 'watching')
    or (
      exists (select 1 from ${watches} w where w.user_id = ${userId} and w.space_id = ${pages.spaceId})
      and not exists (select 1 from ${watches} w where w.user_id = ${userId} and w.page_id = ${pages.id} and w.state = 'muted')
    )
  )`;
  const recent = and(
    isNotNull(pages.currentVersion),
    sql`exists (
      select 1 from ${pageVersions} v
      where v.page_id = ${pages.id} and v.number = ${pages.currentVersion}
        and v.published_by_user_id <> ${userId}
        and v.created_at >= now() - make_interval(days => ${WATCHED_DAYS})
    )`,
    watched,
  )!;
  const spaceIds = await spacesOf(tx, recent);
  if (spaceIds.length === 0) return [];
  const rows = await tx
    .select({
      id: pages.id,
      title: pages.title,
      slug: pages.slug,
      spaceId: pages.spaceId,
      spaceName,
      at: pageVersions.createdAt,
      by: publisher.name,
      verificationStatus: pages.verificationStatus,
      validUntil: pages.validUntil,
    })
    .from(pages)
    .innerJoin(spaces, eq(spaces.id, pages.spaceId))
    .leftJoin(owner, eq(owner.id, spaces.ownerUserId))
    .innerJoin(
      pageVersions,
      and(eq(pageVersions.pageId, pages.id), eq(pageVersions.number, pages.currentVersion)),
    )
    .innerJoin(publisher, eq(publisher.id, pageVersions.publishedByUserId))
    .where(and(recent, isNull(pages.trashedAt), pageFilterIn(userId, "page.view", spaceIds)))
    .orderBy(desc(pageVersions.createdAt), desc(pages.id))
    .limit(limit);
  return shown(rows);
}

export type Home = {
  tasks: ListedTask[];
  review: HomePage[];
  drafts: HomePage[];
  watched: HomePage[];
  recent: ListedItem[];
  favorites: ListedItem[];
  /** The section shown in full, if one was asked for. */
  more?: HomeSection;
};

/** The six sections of home (12.1, D11). One may be asked for with up to 50 items. */
export async function getHome(
  database: Database,
  actor: Actor | null,
  options: { more?: HomeSection } = {},
): Promise<Home> {
  const limit = (section: HomeSection) => (options.more === section ? MORE_ITEMS : HOME_ITEMS);
  const sections = await withTransaction(database, async (tx) => {
    const user = await requireUser(tx, actor);
    return {
      tasks: await listTasksFor(tx, user, { limit: limit("tasks") }),
      review: await awaitingReview(tx, user.id, limit("review")),
      drafts: await myDrafts(tx, user.id, limit("drafts")),
      watched: await watchedUpdates(tx, user.id, limit("watched")),
    };
  });
  return {
    ...sections,
    recent: await listRecent(database, actor, { limit: limit("recent") }),
    favorites: (await listFavorites(database, actor)).slice(0, limit("favorites")),
    more: options.more,
  };
}
