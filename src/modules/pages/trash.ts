import { and, asc, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";

import type { Database } from "@/db";
import {
  accessRequests,
  discardedDrafts,
  notifications,
  pageDrafts,
  pageLabels,
  pageRestrictions,
  pages,
  pageSlugs,
  pageVersions,
  removedPageVersions,
  users,
  watches,
} from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import { updateVersioned } from "@/infrastructure/transactions/update-versioned";
import { withTransaction, type Transaction } from "@/infrastructure/transactions/with-transaction";
import { deleteComments } from "@/modules/comments/page-changes";
import { purgeFilesOfPage } from "@/modules/files/page-files";
import { pastTrashPeriod } from "@/modules/organization/retention";
import type { Actor } from "@/modules/permissions/authorize";
import { blockedPages, requirePagePermission, type PageRow } from "@/modules/permissions/page-access";
import { requireSpacePermission } from "@/modules/permissions/space-access";
import { deletePageEntries, refreshPageEntry } from "@/modules/search/entries";
import { forgetPage } from "@/modules/search/personal-lists";

import { auditPage } from "./page-audit";
import { deleteRestrictions, keepViewSets, loadViewSets } from "./restriction-sets";
import { deletePageTasks } from "./tasks";
import { assertSlugFree, slugify, takeSlug } from "./titles";
import { ancestorIds, nextPosition } from "./tree";

const PURGE_BATCH = 50;

/**
 * Trashes one page. Its children move up a level, keeping the view restrictions they inherited from
 * it. The page keeps those it inherited, so restoring can't widen access either.
 */
export async function trashPage(
  database: Database,
  actor: Actor | null,
  input: { pageId: string; expectedVersion: number },
): Promise<void> {
  await withTransaction(database, async (tx) => {
    const { user, page } = await requirePagePermission(tx, actor, input.pageId, "page.delete", {
      lock: "space",
    });
    const own = await loadViewSets(tx, [page.id]);
    const children = await tx
      .select({ id: pages.id })
      .from(pages)
      .where(and(eq(pages.parentId, page.id), isNull(pages.trashedAt)))
      .orderBy(asc(pages.position), asc(pages.id));
    for (const child of children) {
      await keepViewSets(tx, child.id, own);
      await tx
        .update(pages)
        .set({
          parentId: page.parentId,
          position: await nextPosition(tx, page.spaceId, page.parentId),
          version: sql`${pages.version} + 1`,
        })
        .where(eq(pages.id, child.id));
    }
    await keepViewSets(tx, page.id, await loadViewSets(tx, await ancestorIds(tx, page.id)));
    await updateVersioned(
      tx,
      pages,
      { id: page.id, expectedVersion: input.expectedVersion },
      { trashedAt: sql`now()`, trashedByUserId: user.id },
    );
    await auditPage(tx, actor!, page, "pages.trashed", {});
  });
}

/** For space admins. The title only of pages they could view. */
export async function listTrash(database: Database, actor: Actor | null, spaceId: string) {
  return withTransaction(database, async (tx) => {
    const { user } = await requireSpacePermission(tx, actor, spaceId, "space.administer");
    // A trashed page holds every restriction that applied to it.
    const hidden = sql<boolean>`exists (select 1 from ${blockedPages(user.id, spaceId)} b where b.page_id = ${pages.id} and (b.kind = 'view' or ${pages.currentVersion} is null))`;
    const rows = await tx
      .select({
        id: pages.id,
        title: pages.title,
        hidden,
        trashedAt: pages.trashedAt,
        trashedBy: users.name,
        version: pages.version,
      })
      .from(pages)
      .innerJoin(users, eq(users.id, pages.trashedByUserId))
      .where(and(eq(pages.spaceId, spaceId), isNotNull(pages.trashedAt)))
      .orderBy(desc(pages.trashedAt), asc(pages.id));
    return rows.map(({ hidden: isHidden, title, ...row }) => ({
      ...row,
      title: isHidden ? null : title,
    }));
  });
}

async function requireTrashed(
  tx: Transaction,
  actor: Actor | null,
  input: { spaceId: string; pageId: string },
): Promise<PageRow> {
  await requireSpacePermission(tx, actor, input.spaceId, "space.administer", { lock: true });
  const [page] = await tx
    .select()
    .from(pages)
    .where(
      and(
        eq(pages.id, input.pageId),
        eq(pages.spaceId, input.spaceId),
        isNotNull(pages.trashedAt),
      ),
    )
    .for("update");
  if (!page) throw new AppError("not_found");
  return page;
}

/** Returns a page to its old parent, or the top level. A title clash is a conflict. */
export async function restorePage(
  database: Database,
  actor: Actor | null,
  input: { spaceId: string; pageId: string; newTitle?: string },
): Promise<void> {
  await withTransaction(database, async (tx) => {
    const page = await requireTrashed(tx, actor, input);
    const title = input.newTitle ?? page.title;
    const slug = slugify(title);
    await assertSlugFree(tx, page.spaceId, slug, page.id);
    await takeSlug(tx, page.spaceId, slug);

    const [parent] = page.parentId
      ? await tx
          .select({ id: pages.id })
          .from(pages)
          .where(and(eq(pages.id, page.parentId), isNull(pages.trashedAt)))
      : [];
    const parentId = parent?.id ?? null;
    await tx
      .update(pages)
      .set({
        parentId,
        position: await nextPosition(tx, page.spaceId, parentId),
        title,
        slug,
        trashedAt: null,
        trashedByUserId: null,
        version: sql`${pages.version} + 1`,
      })
      .where(eq(pages.id, page.id));
    if (input.newTitle) {
      await tx
        .update(pageDrafts)
        .set({ title, version: sql`${pageDrafts.version} + 1` })
        .where(eq(pageDrafts.pageId, page.id));
    }
    // It may have a new title.
    await refreshPageEntry(tx, page.id);
    await auditPage(tx, actor!, page, "pages.restored", {});
  });
}

/**
 * Deletes a page and everything stored with it, for deleting a whole space (1.5, C1). Pages below
 * it lose their parent. The caller has locked the space, which nobody can use any more.
 */
export async function purgePageRow(tx: Transaction, page: PageRow): Promise<void> {
  await purge(tx, "system", page);
}

/** Deletes a trashed page and everything stored with it. Can't be undone. */
async function purge(tx: Transaction, actor: Actor | "system", page: PageRow): Promise<void> {
  await auditPage(tx, actor, page, "pages.purged", {});
  await deletePageEntries(tx, [page.id]);
  await deletePageTasks(tx, page.id);
  await tx.delete(pageLabels).where(eq(pageLabels.pageId, page.id));
  await forgetPage(tx, page.id);
  await purgeFilesOfPage(tx, actor, page);
  // Lets the append-only trigger accept deletions for this page, in this transaction only.
  await tx.execute(sql`select set_config('scribehall.purging_page', ${page.id}, true)`);
  await tx.delete(pageVersions).where(eq(pageVersions.pageId, page.id));
  await tx.delete(removedPageVersions).where(eq(removedPageVersions.pageId, page.id));
  await tx.execute(sql`select set_config('scribehall.purging_page', '', true)`);

  const restrictions = await tx
    .select({ id: pageRestrictions.id })
    .from(pageRestrictions)
    .where(eq(pageRestrictions.pageId, page.id));
  await deleteRestrictions(
    tx,
    restrictions.map(({ id }) => id),
  );
  await tx.delete(discardedDrafts).where(eq(discardedDrafts.pageId, page.id));
  await tx.delete(pageDrafts).where(eq(pageDrafts.pageId, page.id));
  await tx.delete(pageSlugs).where(eq(pageSlugs.pageId, page.id));
  await tx.delete(notifications).where(eq(notifications.pageId, page.id));
  await deleteComments(tx, page.id);
  await tx.delete(watches).where(eq(watches.pageId, page.id));
  await tx.delete(accessRequests).where(eq(accessRequests.pageId, page.id));
  // Only other trashed pages can still name it as their parent.
  await tx.update(pages).set({ parentId: null }).where(eq(pages.parentId, page.id));
  await tx
    .update(pages)
    .set({ copiedFromPageId: null })
    .where(eq(pages.copiedFromPageId, page.id));
  await tx.delete(pages).where(eq(pages.id, page.id));
}

export async function purgePage(
  database: Database,
  actor: Actor | null,
  input: { spaceId: string; pageId: string },
): Promise<void> {
  await withTransaction(database, async (tx) => {
    await purge(tx, actor!, await requireTrashed(tx, actor, input));
  });
}

/** For the hourly cleanup. Each page is its own transaction. */
export async function purgeOldTrash(database: Database): Promise<number> {
  const old = and(
    isNotNull(pages.trashedAt),
    pastTrashPeriod(pages.trashedAt, pages.organizationId),
  );
  const due = await database
    .select({ id: pages.id })
    .from(pages)
    .where(old)
    .orderBy(asc(pages.trashedAt))
    .limit(PURGE_BATCH);
  let purged = 0;
  for (const { id } of due) {
    purged += await withTransaction(database, async (tx) => {
      // It may have been restored meanwhile.
      const [page] = await tx
        .select()
        .from(pages)
        .where(and(eq(pages.id, id), old))
        .for("update", { skipLocked: true });
      if (!page) return 0;
      await purge(tx, "system", page);
      return 1;
    });
  }
  return purged;
}
