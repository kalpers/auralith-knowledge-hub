import { and, count, desc, eq, inArray, notInArray, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { Database } from "@/db";
import { favorites, pages, recentItems, spaces, users } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import { logger } from "@/infrastructure/logging/logger";
import { withTransaction, type Transaction } from "@/infrastructure/transactions/with-transaction";
import { pagePath } from "@/modules/pages/page-path";
import { requireUser, type Actor } from "@/modules/permissions/authorize";
import { pageFilter, requirePagePermission } from "@/modules/permissions/page-access";
import { requireSpacePermission, spaceFilter } from "@/modules/permissions/space-access";

// Favorites and recent items: private to each person (8.5), listed only while they can still view
// what they name.

export const MAX_FAVORITES = 500;
export const MAX_RECENT = 100;

export type Target = { pageId: string } | { spaceId: string };

/** More favorites than a person may have (D17). */
export class FavoriteLimitError extends AppError {
  constructor() {
    super("validation_failed");
  }
}

/** Missing and hidden items are both not found. */
async function requireTarget(tx: Transaction, actor: Actor | null, target: Target) {
  if ("pageId" in target) {
    const { user, page } = await requirePagePermission(tx, actor, target.pageId, "page.view");
    return { user, values: { pageId: page.id, spaceId: null } };
  }
  const { user, space } = await requireSpacePermission(tx, actor, target.spaceId, "space.view");
  return { user, values: { pageId: null, spaceId: space.id } };
}

const matches = (table: typeof favorites | typeof recentItems, target: Target) =>
  "pageId" in target ? eq(table.pageId, target.pageId) : eq(table.spaceId, target.spaceId);

export async function isFavorite(database: Database, actor: Actor | null, target: Target): Promise<boolean> {
  return withTransaction(database, async (tx) => {
    const { user } = await requireTarget(tx, actor, target);
    const [row] = await tx
      .select({ id: favorites.id })
      .from(favorites)
      .where(and(eq(favorites.userId, user.id), matches(favorites, target)));
    return Boolean(row);
  });
}

export async function setFavorite(
  database: Database,
  actor: Actor | null,
  input: Target & { on: boolean },
): Promise<void> {
  await withTransaction(database, async (tx) => {
    const { user, values } = await requireTarget(tx, actor, input);
    if (!input.on) {
      await tx.delete(favorites).where(and(eq(favorites.userId, user.id), matches(favorites, input)));
      return;
    }
    // Each person's favorites take turns, so the limit holds.
    await tx.select({ id: users.id }).from(users).where(eq(users.id, user.id)).for("no key update");
    const [{ total }] = await tx.select({ total: count() }).from(favorites).where(eq(favorites.userId, user.id));
    if (total >= MAX_FAVORITES) throw new FavoriteLimitError();
    await tx
      .insert(favorites)
      .values({ organizationId: user.organizationId, userId: user.id, ...values })
      .onConflictDoNothing();
  });
}

/**
 * Records that the person opened a page, its editor or a space, once per item (D18). Part of a
 * command whose transaction has authorized them.
 */
export async function recordOpened(
  tx: Transaction,
  user: { id: string; organizationId: string },
  target: Target,
): Promise<void> {
  const values = "pageId" in target ? { pageId: target.pageId, spaceId: null } : { pageId: null, spaceId: target.spaceId };
  await tx
    .insert(recentItems)
    .values({ organizationId: user.organizationId, userId: user.id, ...values })
    .onConflictDoUpdate({
      target: [recentItems.userId, recentItems.pageId, recentItems.spaceId],
      set: { openedAt: sql`clock_timestamp()` },
    });
  const kept = tx
    .select({ id: recentItems.id })
    .from(recentItems)
    .where(eq(recentItems.userId, user.id))
    .orderBy(desc(recentItems.openedAt), desc(recentItems.id))
    .limit(MAX_RECENT);
  await tx.delete(recentItems).where(and(eq(recentItems.userId, user.id), notInArray(recentItems.id, kept)));
}

/**
 * For screens: records the visit in its own transaction, after the screen's data is loaded. A failure
 * is logged and the screen still shows (D19).
 */
export async function recordVisit(database: Database, actor: Actor | null, target: Target): Promise<void> {
  try {
    await withTransaction(database, async (tx) => {
      const { user } = await requireTarget(tx, actor, target);
      await recordOpened(tx, user, target);
    });
  } catch (error) {
    if (error instanceof AppError) return;
    logger.error("Recording a recent item failed", { error });
  }
}

export type ListedItem = {
  kind: "page" | "space";
  id: string;
  title: string;
  path: string;
  spaceName: string;
  at: Date;
};

const owner = alias(users, "space_owner");
const spaceName = sql<string>`coalesce(${spaces.name}, ${owner.name} || ' (personal space)')`;

async function listItems(
  tx: Transaction,
  userId: string,
  table: typeof favorites | typeof recentItems,
  at: SQL<Date>,
  limit: number,
): Promise<ListedItem[]> {
  const entries = await tx
    .select({ pageId: table.pageId, spaceId: table.spaceId, at })
    .from(table)
    .where(eq(table.userId, userId))
    .orderBy(desc(at), desc(table.id))
    .limit(limit);
  const pageIds = entries.flatMap(({ pageId }) => (pageId ? [pageId] : []));
  const spaceIds = entries.flatMap(({ spaceId }) => (spaceId ? [spaceId] : []));
  const shownPages =
    pageIds.length === 0
      ? []
      : await tx
          .select({ id: pages.id, title: pages.title, slug: pages.slug, spaceId: pages.spaceId, spaceName })
          .from(pages)
          .innerJoin(spaces, eq(spaces.id, pages.spaceId))
          .leftJoin(owner, eq(owner.id, spaces.ownerUserId))
          .where(and(inArray(pages.id, pageIds), pageFilter(userId, "page.view")));
  const shownSpaces =
    spaceIds.length === 0
      ? []
      : await tx
          .select({ id: spaces.id, spaceName })
          .from(spaces)
          .leftJoin(owner, eq(owner.id, spaces.ownerUserId))
          .where(and(inArray(spaces.id, spaceIds), spaceFilter(userId, "space.view")));
  const byPage = new Map(shownPages.map((page) => [page.id, page]));
  const bySpace = new Map(shownSpaces.map((space) => [space.id, space]));
  return entries.flatMap((entry): ListedItem[] => {
    const page = entry.pageId ? byPage.get(entry.pageId) : undefined;
    if (page) {
      return [{ kind: "page", id: page.id, title: page.title, path: pagePath(page), spaceName: page.spaceName, at: entry.at }];
    }
    const space = entry.spaceId ? bySpace.get(entry.spaceId) : undefined;
    if (space) {
      return [{ kind: "space", id: space.id, title: space.spaceName, path: `/spaces/${space.id}`, spaceName: space.spaceName, at: entry.at }];
    }
    // Hidden, trashed or gone: not listed (D17).
    return [];
  });
}

export async function listFavorites(database: Database, actor: Actor | null): Promise<ListedItem[]> {
  return withTransaction(database, async (tx) => {
    const user = await requireUser(tx, actor);
    return listItems(tx, user.id, favorites, sql<Date>`${favorites.createdAt}`, MAX_FAVORITES);
  });
}

export async function listRecent(
  database: Database,
  actor: Actor | null,
  options: { limit?: number } = {},
): Promise<ListedItem[]> {
  return withTransaction(database, async (tx) => {
    const user = await requireUser(tx, actor);
    const items = await listItems(tx, user.id, recentItems, sql<Date>`${recentItems.openedAt}`, MAX_RECENT);
    return items.slice(0, options.limit ?? MAX_RECENT);
  });
}

/** Before a page is purged. */
export async function forgetPage(tx: Transaction, pageId: string): Promise<void> {
  await tx.delete(favorites).where(eq(favorites.pageId, pageId));
  await tx.delete(recentItems).where(eq(recentItems.pageId, pageId));
}

/** When a person is anonymized (13.6). */
export async function forgetPerson(tx: Transaction, userId: string): Promise<void> {
  await tx.delete(favorites).where(eq(favorites.userId, userId));
  await tx.delete(recentItems).where(eq(recentItems.userId, userId));
}
