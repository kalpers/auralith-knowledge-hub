import { and, asc, eq, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { Database } from "@/db";
import { pages, spaces, users, watches } from "@/db/schema";
import { withTransaction, type Transaction } from "@/infrastructure/transactions/with-transaction";
import { pagePath } from "@/modules/pages/page-path";
import { requireUser, type Actor } from "@/modules/permissions/authorize";
import { pageFilter, requirePagePermission } from "@/modules/permissions/page-access";
import { requireSpacePermission, spaceFilter } from "@/modules/permissions/space-access";

const MAX_LISTED = 200;
const spaceOwner = alias(users, "space_owner");
const spaceName = sql<string>`coalesce(${spaces.name}, ${spaceOwner.name} || ' (personal space)')`;

async function watchesSpace(tx: Transaction, userId: string, spaceId: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: watches.id })
    .from(watches)
    .where(and(eq(watches.userId, userId), eq(watches.spaceId, spaceId)));
  return Boolean(row);
}

/** Whether the actor hears of changes to a page, and whether that is through its space. */
export async function getPageWatch(database: Database, actor: Actor | null, pageId: string) {
  return withTransaction(database, async (tx) => {
    const { user, page } = await requirePagePermission(tx, actor, pageId, "page.view");
    const [own] = await tx
      .select({ state: watches.state })
      .from(watches)
      .where(and(eq(watches.userId, user.id), eq(watches.pageId, page.id)));
    const throughSpace = await watchesSpace(tx, user.id, page.spaceId);
    return {
      watching: own ? own.state === "watching" : throughSpace,
      throughSpace: throughSpace && !own,
    };
  });
}

export async function getSpaceWatch(database: Database, actor: Actor | null, spaceId: string) {
  return withTransaction(database, async (tx) => {
    const { user, space } = await requireSpacePermission(tx, actor, spaceId, "space.view");
    return { watching: await watchesSpace(tx, user.id, space.id) };
  });
}

/** Unwatching is remembered, and silences the page in a watched space too (D14). */
export async function setPageWatch(
  database: Database,
  actor: Actor | null,
  input: { pageId: string; watching: boolean },
): Promise<void> {
  await withTransaction(database, async (tx) => {
    const { user, page } = await requirePagePermission(tx, actor, input.pageId, "page.view", {
      lock: "page",
    });
    const state = input.watching ? ("watching" as const) : ("muted" as const);
    await tx
      .insert(watches)
      .values({ organizationId: user.organizationId, userId: user.id, pageId: page.id, state })
      .onConflictDoUpdate({
        target: [watches.userId, watches.pageId, watches.spaceId],
        set: { state },
      });
  });
}

export async function setSpaceWatch(
  database: Database,
  actor: Actor | null,
  input: { spaceId: string; watching: boolean },
): Promise<void> {
  await withTransaction(database, async (tx) => {
    const { user, space } = await requireSpacePermission(tx, actor, input.spaceId, "space.view");
    if (!input.watching) {
      await tx
        .delete(watches)
        .where(and(eq(watches.userId, user.id), eq(watches.spaceId, space.id)));
      return;
    }
    await tx
      .insert(watches)
      .values({
        organizationId: user.organizationId,
        userId: user.id,
        spaceId: space.id,
        state: "watching",
      })
      .onConflictDoNothing();
  });
}

/** What the actor watches or muted, as far as they can view it. */
export async function listMyWatches(database: Database, actor: Actor | null) {
  return withTransaction(database, async (tx) => {
    const user = await requireUser(tx, actor);
    const watchedSpaces = await tx
      .select({ id: spaces.id, name: spaceName })
      .from(watches)
      .innerJoin(spaces, eq(spaces.id, watches.spaceId))
      .leftJoin(spaceOwner, eq(spaceOwner.id, spaces.ownerUserId))
      .where(and(eq(watches.userId, user.id), spaceFilter(user.id, "space.view")))
      .orderBy(asc(sql`lower(${spaceName})`), asc(spaces.id));
    const rows = await tx
      .select({
        id: pages.id,
        title: pages.title,
        spaceId: pages.spaceId,
        slug: pages.slug,
        spaceName,
        state: watches.state,
      })
      .from(watches)
      .innerJoin(pages, eq(pages.id, watches.pageId))
      .innerJoin(spaces, eq(spaces.id, pages.spaceId))
      .leftJoin(spaceOwner, eq(spaceOwner.id, spaces.ownerUserId))
      .where(and(eq(watches.userId, user.id), pageFilter(user.id, "page.view")))
      .orderBy(sql`${watches.createdAt} desc`, asc(pages.id))
      .limit(MAX_LISTED + 1);
    return {
      spaces: watchedSpaces,
      pages: rows
        .slice(0, MAX_LISTED)
        .map(({ slug, ...row }) => ({ ...row, path: pagePath({ spaceId: row.spaceId, slug }) })),
      more: rows.length > MAX_LISTED,
    };
  });
}
