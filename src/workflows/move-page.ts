import { and, asc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";

import type { Database } from "@/db";
import { pageDrafts, pages, pageSlugs, spaces, users } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import { runIdempotent } from "@/infrastructure/idempotency/run-idempotent";
import { withTransaction, type Transaction } from "@/infrastructure/transactions/with-transaction";
import { writeAuditEvents } from "@/modules/auditing/write-audit-event";
import { auditPage } from "@/modules/pages/page-audit";
import { pagePath } from "@/modules/pages/page-path";
import { keepViewSets, loadViewSets } from "@/modules/pages/restriction-sets";
import { slugify, titleInput } from "@/modules/pages/titles";
import { ancestorIds, nextPosition } from "@/modules/pages/tree";
import type { Actor } from "@/modules/permissions/authorize";
import {
  lockSpaces,
  pageFilter,
  requirePagePermission,
  requirePlacement,
  type PageRow,
} from "@/modules/permissions/page-access";
import { requireSpacePermission } from "@/modules/permissions/space-access";
import { refreshPageEntry } from "@/modules/search/entries";

import { findTitleClashes, type TitleClash } from "./move-rules";

/** Some page below the one moved can't be viewed or edited by the mover (2.10, C4). */
export class MoveBlockedError extends AppError {
  constructor() {
    super("forbidden");
  }
}

/** Titles used in the target space. The mover gives these pages new titles (2.12, D10). */
export class TitleClashError extends AppError {
  constructor(readonly clashes: TitleClash[]) {
    super("conflict");
  }
}

/** The page and every page below it that isn't in the trash, parents first. */
async function loadTree(tx: Transaction, root: PageRow): Promise<PageRow[]> {
  const rows = await tx
    .select()
    .from(pages)
    .where(and(eq(pages.spaceId, root.spaceId), isNull(pages.trashedAt)))
    .orderBy(asc(pages.position), asc(pages.id));
  const tree = [root];
  for (let index = 0; index < tree.length; index += 1) {
    tree.push(...rows.filter((row) => row.parentId === tree[index].id));
  }
  return tree;
}

/**
 * Moves a page and every page below it to another space (2.4, 2.10). The mover needs delete on the
 * page, edit on every page below it and create permission at the new place. Restrictions stay,
 * including those inherited from ancestors left behind, so nobody gains access from the move except
 * through the target space's grants.
 */
export async function movePageToSpace(
  database: Database,
  actor: Actor | null,
  input: {
    pageId: string;
    spaceId: string;
    parentId: string | null;
    /** New titles, by page ID, for pages whose titles are used in the target space. */
    titles: Record<string, string>;
    key: string;
  },
): Promise<{ path: string }> {
  return withTransaction(database, async (tx) => {
    const [found] = await tx
      .select({ spaceId: pages.spaceId })
      .from(pages)
      .where(eq(pages.id, input.pageId));
    await lockSpaces(tx, [found?.spaceId, input.spaceId].filter((id) => id !== undefined));

    const authorize = async () => {
      const { user, page } = await requirePagePermission(tx, actor, input.pageId, "page.delete", {
        lock: "page",
      });
      // Moves within a space are the tree's own (movePage).
      if (page.spaceId === input.spaceId) throw new AppError("validation_failed");
      await requirePlacement(tx, actor, input.spaceId, input.parentId);
      const tree = await loadTree(tx, page);
      const editable = await tx
        .select({ id: pages.id })
        .from(pages)
        .where(
          and(
            inArray(
              pages.id,
              tree.map(({ id }) => id),
            ),
            pageFilter(user.id, "page.edit", page.spaceId),
          ),
        );
      if (editable.length !== tree.length) throw new MoveBlockedError();
      return { user, page, tree };
    };

    // A repeat of a move already made finds the page in its new space, where the mover may not be
    // able to delete it. Viewing it there is enough to be told it was moved.
    const [current] = await tx.select({ spaceId: pages.spaceId }).from(pages).where(eq(pages.id, input.pageId));
    const repeat = current?.spaceId === input.spaceId;
    const { user } = repeat
      ? await requirePagePermission(tx, actor, input.pageId, "page.view")
      : await authorize();
    for (const title of Object.values(input.titles)) titleInput.parse(title);
    await runIdempotent(tx, {
      organizationId: user.organizationId,
      actorUserId: user.id,
      operation: "pages.move-to-space",
      key: input.key,
      input: {
        pageId: input.pageId,
        spaceId: input.spaceId,
        parentId: input.parentId,
        titles: input.titles,
      },
      authorize: async () => {
        if (repeat) await requirePagePermission(tx, actor, input.pageId, "page.view");
        else await authorize();
      },
      execute: async () => {
        const { page, tree } = await authorize();
        await moveTree(tx, actor!, page, tree, input);
        return { pageId: page.id };
      },
    });
    const [moved] = await tx.select().from(pages).where(eq(pages.id, input.pageId));
    return { path: pagePath(moved) };
  });
}

/**
 * What a move to another space would meet, before it is tried: whether the mover may move the
 * whole tree (C4), and which titles are used there (D10). Needs delete on the page and edit in the
 * target space, as the move does.
 */
export async function previewMoveToSpace(
  database: Database,
  actor: Actor | null,
  input: { pageId: string; spaceId: string },
): Promise<{ pages: number; blocked: boolean; clashes: TitleClash[] }> {
  return withTransaction(database, async (tx) => {
    const { user, page } = await requirePagePermission(tx, actor, input.pageId, "page.delete");
    if (page.spaceId === input.spaceId) throw new AppError("validation_failed");
    await requireSpacePermission(tx, actor, input.spaceId, "space.edit");
    const tree = await loadTree(tx, page);
    const editable = await tx
      .select({ id: pages.id })
      .from(pages)
      .where(
        and(
          inArray(
            pages.id,
            tree.map(({ id }) => id),
          ),
          pageFilter(user.id, "page.edit", page.spaceId),
        ),
      );
    if (editable.length !== tree.length) return { pages: 0, blocked: true, clashes: [] };
    const taken = await tx
      .select({ slug: pages.slug })
      .from(pages)
      .where(and(eq(pages.spaceId, input.spaceId), isNull(pages.trashedAt)));
    return {
      pages: tree.length,
      blocked: false,
      clashes: findTitleClashes(tree, new Set(taken.map(({ slug }) => slug))),
    };
  });
}

async function moveTree(
  tx: Transaction,
  actor: Actor,
  page: PageRow,
  tree: PageRow[],
  input: { spaceId: string; parentId: string | null; titles: Record<string, string> },
): Promise<void> {
  const ids = tree.map(({ id }) => id);
  const taken = await tx
    .select({ slug: pages.slug })
    .from(pages)
    .where(and(eq(pages.spaceId, input.spaceId), isNull(pages.trashedAt)));
  const clashes = findTitleClashes(
    tree.map(({ id, title }) => ({ id, title, newTitle: input.titles[id] })),
    new Set(taken.map(({ slug }) => slug)),
  );
  if (clashes.length > 0) throw new TitleClashError(clashes);

  // Restrictions it inherited from ancestors left behind stay with it, as trashing keeps them.
  await keepViewSets(tx, page.id, await loadViewSets(tx, await ancestorIds(tx, page.id)));
  // Trashed pages below stay in this space's trash, at its top level (D8).
  await tx
    .update(pages)
    .set({ parentId: null, version: sql`${pages.version} + 1` })
    .where(and(inArray(pages.parentId, ids), isNotNull(pages.trashedAt)));
  // The old addresses redirect to the new ones (D11).
  const published = tree.filter((row) => row.currentVersion !== null);
  if (published.length > 0) {
    await tx
      .insert(pageSlugs)
      .values(published.map((row) => ({ organizationId: row.organizationId, spaceId: row.spaceId, slug: row.slug, pageId: row.id })))
      .onConflictDoUpdate({ target: [pageSlugs.spaceId, pageSlugs.slug], set: { pageId: sql`excluded.page_id` } });
  }

  const renamed = tree.filter((row) => input.titles[row.id] !== undefined);
  const slugs = new Map(tree.map((row) => [row.id, slugify(input.titles[row.id] ?? row.title)]));
  // Taking a slug ends any redirect from it there (2.11).
  await tx
    .delete(pageSlugs)
    .where(and(eq(pageSlugs.spaceId, input.spaceId), inArray(pageSlugs.slug, [...slugs.values()])));
  const position = await nextPosition(tx, input.spaceId, input.parentId);
  // One statement, so parents and children are never in different spaces.
  await tx
    .update(pages)
    .set({
      spaceId: input.spaceId,
      parentId: sql`case when ${pages.id} = ${page.id} then ${input.parentId}::uuid else ${pages.parentId} end`,
      position: sql`case when ${pages.id} = ${page.id} then ${position} else ${pages.position} end`,
      title: sql`coalesce((${sql.param(JSON.stringify(input.titles))}::jsonb ->> ${pages.id}::text), ${pages.title})`,
      slug: sql`(${sql.param(JSON.stringify(Object.fromEntries(slugs)))}::jsonb ->> ${pages.id}::text)`,
      version: sql`${pages.version} + 1`,
    })
    .where(inArray(pages.id, ids));
  for (const row of renamed) {
    await tx
      .update(pageDrafts)
      .set({ title: input.titles[row.id], version: sql`${pageDrafts.version} + 1` })
      .where(eq(pageDrafts.pageId, row.id));
    await refreshPageEntry(tx, row.id);
  }

  const [target] = await tx.select({ sbuId: spaces.sbuId }).from(spaces).where(eq(spaces.id, input.spaceId));
  await writeAuditEvents(tx, {
    organizationId: page.organizationId,
    event: "pages.moved",
    actor: { type: "user", userId: actor.userId },
    sbuId: target.sbuId,
    requestId: actor.requestId,
    targets: tree.map((row) => ({
      type: "page",
      id: row.id,
      details: {
        fromParentId: row.parentId,
        toParentId: row.id === page.id ? input.parentId : row.parentId,
        fromSpaceId: page.spaceId,
        toSpaceId: input.spaceId,
      },
    })),
  });
  await keepOwnersAbleToEdit(tx, actor, tree, input.spaceId);
}

/** Owners who can't edit their pages in the new space are replaced by the mover (D12). */
async function keepOwnersAbleToEdit(
  tx: Transaction,
  actor: Actor,
  tree: PageRow[],
  spaceId: string,
): Promise<void> {
  const others = [...new Set(tree.map(({ ownerUserId }) => ownerUserId))].filter((id) => id !== actor.userId);
  for (const ownerId of others) {
    const owned = tree.filter((row) => row.ownerUserId === ownerId).map(({ id }) => id);
    const [owner] = await tx.select({ status: users.status }).from(users).where(eq(users.id, ownerId));
    const editable =
      owner?.status === "active"
        ? (
            await tx
              .select({ id: pages.id })
              .from(pages)
              .where(and(inArray(pages.id, owned), pageFilter(ownerId, "page.edit", spaceId)))
          ).map(({ id }) => id)
        : [];
    const lost = owned.filter((id) => !editable.includes(id));
    if (lost.length === 0) continue;
    await tx
      .update(pages)
      .set({ ownerUserId: actor.userId, version: sql`${pages.version} + 1` })
      .where(inArray(pages.id, lost));
    for (const id of lost) {
      await auditPage(tx, actor, { id, organizationId: tree[0].organizationId, spaceId }, "pages.owner-changed", {
        fromUserId: ownerId,
        toUserId: actor.userId,
      });
    }
  }
}