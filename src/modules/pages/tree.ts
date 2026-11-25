import { and, asc, eq, isNull, sql } from "drizzle-orm";

import { pages } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import type { Transaction } from "@/infrastructure/transactions/with-transaction";

/** Callers hold the space's lock. */
export async function nextPosition(
  tx: Transaction,
  spaceId: string,
  parentId: string | null,
): Promise<number> {
  const [row] = await tx
    .select({ next: sql<number>`coalesce(max(${pages.position}) + 1, 0)::int` })
    .from(pages)
    .where(
      and(
        eq(pages.spaceId, spaceId),
        parentId ? eq(pages.parentId, parentId) : isNull(pages.parentId),
        isNull(pages.trashedAt),
      ),
    );
  return row.next;
}

/** Puts a page among its new siblings, before one of them or last. */
export async function placePage(
  tx: Transaction,
  page: { id: string; spaceId: string },
  parentId: string | null,
  beforePageId: string | null,
): Promise<void> {
  const siblings = await tx
    .select({ id: pages.id, position: pages.position })
    .from(pages)
    .where(
      and(
        eq(pages.spaceId, page.spaceId),
        parentId ? eq(pages.parentId, parentId) : isNull(pages.parentId),
        isNull(pages.trashedAt),
      ),
    )
    .orderBy(asc(pages.position), asc(pages.id));
  const order = siblings.map(({ id }) => id).filter((id) => id !== page.id);
  const index = beforePageId ? order.indexOf(beforePageId) : order.length;
  if (index === -1) throw new AppError("not_found");
  order.splice(index, 0, page.id);

  await tx.update(pages).set({ parentId }).where(eq(pages.id, page.id));
  const before = new Map(siblings.map(({ id, position }) => [id, position]));
  for (const [position, id] of order.entries()) {
    if (id === page.id || before.get(id) !== position) {
      await tx.update(pages).set({ position }).where(eq(pages.id, id));
    }
  }
}

/** The page's ancestors, nearest first. */
export async function ancestorIds(tx: Transaction, pageId: string | null): Promise<string[]> {
  if (!pageId) return [];
  const rows = await tx.execute<{ id: string }>(sql`
    with recursive up as (
      select p.id, p.parent_id, 0 as depth from pages p where p.id = ${pageId}
      union all
      select p.id, p.parent_id, up.depth + 1 from pages p join up on p.id = up.parent_id
    )
    select id from up where depth > 0 order by depth
  `);
  return rows.map((row) => row.id);
}

/** Each page under its nearest visible ancestor, in order. */
export type TreeNode = {
  id: string;
  title: string;
  slug: string;
  published: boolean;
  children: TreeNode[];
};

export function buildTree(
  all: { id: string; parentId: string | null }[],
  visible: { id: string; title: string; slug: string; published: boolean }[],
): TreeNode[] {
  const parents = new Map(all.map(({ id, parentId }) => [id, parentId]));
  const nodes = new Map(visible.map((page) => [page.id, { ...page, children: [] } as TreeNode]));
  const roots: TreeNode[] = [];
  for (const page of visible) {
    let parentId = parents.get(page.id) ?? null;
    while (parentId && !nodes.has(parentId)) parentId = parents.get(parentId) ?? null;
    const siblings = parentId ? nodes.get(parentId)!.children : roots;
    siblings.push(nodes.get(page.id)!);
  }
  return roots;
}
