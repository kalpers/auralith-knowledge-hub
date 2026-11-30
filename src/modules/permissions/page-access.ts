import { eq, sql, type SQL } from "drizzle-orm";

import { pages, spaces } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import type { Transaction } from "@/infrastructure/transactions/with-transaction";

import { requireUser, type Actor, type AuthorizedUser } from "./authorize";
import { inGroup, requireSpacePermission, spaceAccess } from "./space-access";

export type PagePermission =
  | "page.view"
  | "page.comment"
  | "page.edit"
  | "page.delete"
  | "page.export";

/**
 * Where access is worked out: every space, one space (an ID or SQL), or one page. The result for
 * the pages in scope is always the same; a smaller scope only does less work.
 */
export type AccessScope = string | SQL | { pageId: string } | undefined;

function isPageScope(scope: AccessScope): scope is { pageId: string } {
  return typeof scope === "object" && scope !== null && "pageId" in scope;
}

/** The page and every page above it, which are the only restrictions that can apply to it. */
function chainOf(pageId: string): SQL {
  return sql`(
    with recursive chain as (
      select id, parent_id from pages where id = ${pageId}
      union all
      select p.id, p.parent_id from pages p join chain c on p.id = c.parent_id
    )
    select id from chain
  )`;
}

/** The restrictions that exclude a user, as (page_id, kind). */
export function blockedPages(userId: string, scope?: AccessScope): SQL {
  const where = isPageScope(scope)
    ? sql`r.page_id in ${chainOf(scope.pageId)}`
    : scope
      ? sql`p.space_id = ${scope}`
      : sql`true`;
  return sql`(
    select r.page_id, r.kind
    from page_restrictions r
    join pages p on p.id = r.page_id
    where ${where} and not exists (
      select 1 from page_restriction_members m
      where m.restriction_id = r.id and (
        m.user_id = ${userId}
        or (m.group_id is not null and ${inGroup(sql`m.group_id`, sql`${userId}::uuid`)})
      )
    )
  )`;
}

/**
 * Every (page_id, permission) a user has on pages that aren't in the trash. The only definition of
 * page access, built on space access: single checks, trees and lists all use it.
 *
 * - A view restriction that excludes the user hides the page and everything below it.
 * - An edit restriction applies to its own page only. Deleting needs edit.
 * - A page that was never published is visible only to people who can edit it.
 *
 * Giving a space or a page limits the work to it. The result for the pages in scope is the same: a
 * single page only needs the restrictions on itself and the pages above it (Phase 18 D10).
 */
export function pageAccess(userId: string, scope?: AccessScope): SQL {
  const inScope = isPageScope(scope)
    ? sql`p.id = ${scope.pageId}`
    : scope
      ? sql`p.space_id = ${scope}`
      : sql`true`;
  const spaceOfScope = isPageScope(scope)
    ? sql`where a.space_id = (select space_id from pages where id = ${scope.pageId})`
    : scope
      ? sql`where a.space_id = ${scope}`
      : sql``;
  return sql`(
    with recursive
      blocked as materialized ${blockedPages(userId, scope)},
      hidden as (
        select b.page_id from blocked b where b.kind = 'view'
        union
        select p.id from pages p join hidden h on p.parent_id = h.page_id
      ),
      space_rights as materialized (select a.space_id, a.permission from ${spaceAccess(userId)} a ${spaceOfScope}),
      visible as (
        select
          p.id as page_id,
          p.space_id,
          p.current_version is not null as published,
          exists (
            select 1 from space_rights e
            where e.space_id = p.space_id and e.permission = 'space.edit'
          ) and not exists (
            select 1 from blocked b where b.page_id = p.id and b.kind = 'edit'
          ) as can_edit
        from pages p
        where p.trashed_at is null and ${inScope} and not exists (
          select 1 from hidden h where h.page_id = p.id
        )
      )
    select v.page_id, replace(s.permission, 'space.', 'page.') as permission
    from visible v
    join space_rights s on s.space_id = v.space_id
    where case
      when s.permission in ('space.view', 'space.comment', 'space.export') then v.published or v.can_edit
      when s.permission in ('space.edit', 'space.delete') then v.can_edit
      else false
    end
  )`;
}

/** A filter for queries on pages. */
export function pageFilter(userId: string, permission: PagePermission, spaceId?: string): SQL {
  return sql`${pages.id} in (select a.page_id from ${pageAccess(userId, spaceId)} a where a.permission = ${permission})`;
}

/** The same filter, worked out in these spaces only, for lists that already know where to look. */
export function pageFilterIn(userId: string, permission: PagePermission, spaceIds: string[]): SQL {
  if (spaceIds.length === 0) return sql`false`;
  const inSpaces = sql`any(${sql.param(`{${spaceIds.join(",")}}`)}::uuid[])`;
  return sql`${pages.id} in (select a.page_id from ${pageAccess(userId, inSpaces)} a where a.permission = ${permission})`;
}

export async function getPagePermissions(
  tx: Transaction,
  userId: string,
  pageId: string,
): Promise<Set<PagePermission>> {
  const rows = await tx.execute<{ permission: PagePermission }>(
    sql`select a.permission from ${pageAccess(userId, { pageId })} a where a.page_id = ${pageId}`,
  );
  return new Set(rows.map((row) => row.permission));
}

export type PageRow = typeof pages.$inferSelect;
export type AuthorizedPage = {
  user: AuthorizedUser;
  page: PageRow;
  permissions: Set<PagePermission>;
};

/**
 * Missing, hidden and trashed pages are all not found. Changes to the tree lock the space, and other
 * changes the page, so they take turns. A space is always locked before its pages.
 */
export async function requirePagePermission(
  tx: Transaction,
  actor: Actor | null,
  pageId: string,
  permission: PagePermission,
  options: { lock?: "space" | "page" } = {},
): Promise<AuthorizedPage> {
  if (options.lock === "space") await lockSpaceOfPage(tx, pageId);
  const load = async () => {
    const query = tx.select().from(pages).where(eq(pages.id, pageId)).$dynamic();
    const [page] = options.lock ? await query.for("no key update") : await query;
    const user = await requireUser(tx, actor);
    if (!page || page.organizationId !== user.organizationId) throw new AppError("not_found");
    return { user, page, permissions: await getPagePermissions(tx, user.id, page.id) };
  };
  // A screen reading several things about one page checks it once (Phase 18 A1). Locks never reuse.
  const found =
    !options.lock && actor?.readChecks
      ? await actor.readChecks.remember(`page:${actor.userId}:${actor.sessionId}:${pageId}`, load)
      : await load();
  if (!found.permissions.has("page.view")) throw new AppError("not_found");
  if (!found.permissions.has(permission)) throw new AppError("forbidden");
  return found;
}

/**
 * Locks spaces in ID order, so two commands that touch the same spaces never wait on each other in
 * a circle. Spaces are always locked before their pages.
 */
export async function lockSpaces(tx: Transaction, spaceIds: string[]): Promise<void> {
  for (const id of [...new Set(spaceIds)].sort()) {
    await tx.select({ id: spaces.id }).from(spaces).where(eq(spaces.id, id)).for("no key update");
  }
}

/**
 * Whether the actor may put a page at a place in a space: under a parent they can edit there, or
 * at the top level with edit permission in the space. Returns the actor. The space is locked.
 */
export async function requirePlacement(
  tx: Transaction,
  actor: Actor | null,
  spaceId: string,
  parentId: string | null,
): Promise<AuthorizedUser> {
  if (!parentId) {
    return (await requireSpacePermission(tx, actor, spaceId, "space.edit", { lock: true })).user;
  }
  await requireSpacePermission(tx, actor, spaceId, "space.view", { lock: true });
  const { user, page } = await requirePagePermission(tx, actor, parentId, "page.edit");
  if (page.spaceId !== spaceId) throw new AppError("not_found");
  return user;
}

export async function lockSpaceOfPage(tx: Transaction, pageId: string): Promise<void> {
  const [page] = await tx
    .select({ spaceId: pages.spaceId })
    .from(pages)
    .where(eq(pages.id, pageId));
  if (!page) return;
  await tx
    .select({ id: spaces.id })
    .from(spaces)
    .where(eq(spaces.id, page.spaceId))
    .for("no key update");
}
