import { and, asc, eq, gt, gte, inArray, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { Database } from "@/db";
import { pages, pageTasks, pageVersions, spaces, users } from "@/db/schema";
import { withTransaction, type Transaction } from "@/infrastructure/transactions/with-transaction";
import { requireUser, type Actor } from "@/modules/permissions/authorize";
import { pageFilterIn } from "@/modules/permissions/page-access";

import { readContent } from "./content";
import { pagePath } from "./page-path";
import { extractTasks } from "./task-rules";
import { utcToday } from "./verification-rules";

export const MAX_LISTED_TASKS = 200;
export const DONE_DAYS = 90;

/** After a publish or restore: the tasks of the page's current version, and no others (D8). */
export async function refreshPageTasks(tx: Transaction, pageId: string): Promise<void> {
  await tx.delete(pageTasks).where(eq(pageTasks.pageId, pageId));
  const [current] = await tx
    .select({
      organizationId: pages.organizationId,
      content: pageVersions.content,
      schemaVersion: pageVersions.schemaVersion,
      createdAt: pageVersions.createdAt,
    })
    .from(pages)
    .innerJoin(
      pageVersions,
      and(eq(pageVersions.pageId, pages.id), eq(pageVersions.number, pages.currentVersion)),
    )
    .where(eq(pages.id, pageId));
  if (!current) return;
  const tasks = extractTasks(readContent(current.content, current.schemaVersion));
  if (tasks.length === 0) return;
  // An assignee who no longer exists in the organization isn't kept.
  const assignees = [...new Set(tasks.flatMap(({ assigneeUserId }) => (assigneeUserId ? [assigneeUserId] : [])))];
  const known = new Set(
    assignees.length === 0
      ? []
      : (
          await tx
            .select({ id: users.id })
            .from(users)
            .where(and(eq(users.organizationId, current.organizationId), inArray(users.id, assignees)))
        ).map(({ id }) => id),
  );
  await tx.insert(pageTasks).values(
    tasks.map((task) => ({
      ...task,
      assigneeUserId: task.assigneeUserId && known.has(task.assigneeUserId) ? task.assigneeUserId : null,
      organizationId: current.organizationId,
      pageId,
      publishedAt: current.createdAt,
    })),
  );
}

/** Before a page is purged. */
export async function deletePageTasks(tx: Transaction, pageId: string): Promise<void> {
  await tx.delete(pageTasks).where(eq(pageTasks.pageId, pageId));
}

const BATCH = 200;

/** Builds every page's tasks from what is stored now. Safe to run again. */
export async function rebuildAllTasks(database: Database): Promise<number> {
  let after = "00000000-0000-0000-0000-000000000000";
  let count = 0;
  for (;;) {
    const batch = await database
      .select({ id: pages.id })
      .from(pages)
      .where(gt(pages.id, after))
      .orderBy(asc(pages.id))
      .limit(BATCH);
    if (batch.length === 0) return count;
    await withTransaction(database, async (tx) => {
      for (const { id } of batch) await refreshPageTasks(tx, id);
    });
    count += batch.length;
    after = batch.at(-1)!.id;
  }
}

const owner = alias(users, "space_owner");

export type ListedTask = {
  pageId: string;
  taskId: string;
  text: string;
  due: string | null;
  overdue: boolean;
  checked: boolean;
  title: string;
  path: string;
  spaceName: string;
  canEdit: boolean;
};

/**
 * Tasks given to the actor on pages they can view now (D9). Open ones, or those done in the last 90
 * days. Trashed pages and pages they can't view are left out.
 */
export async function listTasksFor(
  tx: Transaction,
  user: { id: string },
  options: { done?: boolean; limit?: number } = {},
): Promise<ListedTask[]> {
  const mine = and(
    eq(pageTasks.assigneeUserId, user.id),
    eq(pageTasks.checked, Boolean(options.done)),
    options.done ? gte(pageTasks.publishedAt, sql`now() - make_interval(days => ${DONE_DAYS})`) : undefined,
  );
  const spaceIds = (
    await tx
      .selectDistinct({ id: pages.spaceId })
      .from(pageTasks)
      .innerJoin(pages, eq(pages.id, pageTasks.pageId))
      .where(and(mine, isNull(pages.trashedAt)))
  ).map(({ id }) => id);
  if (spaceIds.length === 0) return [];
  const rows = await tx
    .select({
      pageId: pages.id,
      taskId: pageTasks.taskId,
      text: pageTasks.text,
      due: pageTasks.due,
      checked: pageTasks.checked,
      title: pages.title,
      slug: pages.slug,
      spaceId: pages.spaceId,
      spaceName: sql<string>`coalesce(${spaces.name}, ${owner.name} || ' (personal space)')`,
      canEdit: sql<boolean>`${pageFilterIn(user.id, "page.edit", spaceIds)}`,
    })
    .from(pageTasks)
    .innerJoin(pages, eq(pages.id, pageTasks.pageId))
    .innerJoin(spaces, eq(spaces.id, pages.spaceId))
    .leftJoin(owner, eq(owner.id, spaces.ownerUserId))
    .where(and(mine, pageFilterIn(user.id, "page.view", spaceIds)))
    .orderBy(sql`${pageTasks.due} asc nulls last`, sql`${pageTasks.publishedAt} desc`, asc(pageTasks.id))
    .limit(options.limit ?? MAX_LISTED_TASKS);
  const today = utcToday();
  return rows.map(({ slug, spaceId, ...row }) => ({
    ...row,
    overdue: !row.checked && row.due !== null && row.due < today,
    path: pagePath({ spaceId, slug }),
  }));
}

export async function listMyTasks(
  database: Database,
  actor: Actor | null,
  options: { done?: boolean } = {},
): Promise<ListedTask[]> {
  return withTransaction(database, async (tx) => {
    const user = await requireUser(tx, actor);
    return listTasksFor(tx, user, options);
  });
}
