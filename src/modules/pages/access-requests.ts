import { and, asc, count, eq, isNull, ne, or, sql } from "drizzle-orm";

import type { Database } from "@/db";
import { accessRequests, pages, users } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import { withTransaction } from "@/infrastructure/transactions/with-transaction";
import { createNotice } from "@/modules/auth/account-events";
import { requireUser, type Actor } from "@/modules/permissions/authorize";
import { getPagePermissions, pageFilter, requirePagePermission } from "@/modules/permissions/page-access";
import {
  getSpacePermissions,
  requireSpacePermission,
  spaceAccess,
} from "@/modules/permissions/space-access";

import { auditPage } from "./page-audit";
import { findPageId } from "./pages";

const MAX_OPEN_REQUESTS = 20;

/**
 * Asks for access to the page at an address. The result is the same whether or not the page exists,
 * the person already has access, or a request is open (10.7).
 */
export async function requestAccess(
  database: Database,
  actor: Actor | null,
  input: { spaceId: string; slug: string; note: string },
): Promise<void> {
  await withTransaction(database, async (tx) => {
    const user = await requireUser(tx, actor);
    const pageId = await findPageId(tx, input.spaceId, input.slug);
    const [page] = pageId
      ? await tx
          .select()
          .from(pages)
          .where(
            and(
              eq(pages.id, pageId),
              eq(pages.organizationId, user.organizationId),
              isNull(pages.trashedAt),
            ),
          )
      : [];
    if (!page || (await getPagePermissions(tx, user.id, page.id)).has("page.view")) return;

    const [open] = await tx
      .select({ total: count() })
      .from(accessRequests)
      .where(
        and(eq(accessRequests.requesterUserId, user.id), eq(accessRequests.status, "open")),
      );
    if (open.total >= MAX_OPEN_REQUESTS) return;
    const [created] = await tx
      .insert(accessRequests)
      .values({
        organizationId: user.organizationId,
        pageId: page.id,
        requesterUserId: user.id,
        note: input.note,
      })
      .onConflictDoNothing()
      .returning({ id: accessRequests.id });
    if (!created) return;
    await auditPage(tx, actor!, page, "pages.access-requested", {});

    // The owner is asked only when the space allows it and a restriction is in the way (C5).
    const restricted = (await getSpacePermissions(tx, user.id, page.spaceId)).has("space.view");
    const askable = await tx
      .select({ id: users.id, organizationId: users.organizationId })
      .from(users)
      .where(
        and(
          eq(users.organizationId, user.organizationId),
          eq(users.status, "active"),
          ne(users.id, user.id),
          or(
            restricted ? eq(users.id, page.ownerUserId) : undefined,
            sql`exists (select 1 from ${spaceAccess(sql`users.id`)} a where a.space_id = ${page.spaceId} and a.permission = 'space.administer')`,
          ),
        ),
      );
    for (const person of askable) await createNotice(tx, person, "access_requested", false);
  });
}

const summary = {
  id: accessRequests.id,
  pageId: accessRequests.pageId,
  requester: users.name,
  requesterEmail: users.email,
  note: accessRequests.note,
  createdAt: accessRequests.createdAt,
};

/** Open requests for pages in a space, for its admins. The title only of pages they can view. */
export async function listAccessRequests(
  database: Database,
  actor: Actor | null,
  spaceId: string,
) {
  return withTransaction(database, async (tx) => {
    const { user } = await requireSpacePermission(tx, actor, spaceId, "space.administer");
    return tx
      .select({
        ...summary,
        title: sql<string | null>`case when ${pageFilter(user.id, "page.view", spaceId)} then ${pages.title} end`,
      })
      .from(accessRequests)
      .innerJoin(pages, eq(pages.id, accessRequests.pageId))
      .innerJoin(users, eq(users.id, accessRequests.requesterUserId))
      .where(
        and(
          eq(pages.spaceId, spaceId),
          isNull(pages.trashedAt),
          eq(accessRequests.status, "open"),
          eq(users.status, "active"),
        ),
      )
      .orderBy(asc(accessRequests.createdAt), asc(accessRequests.id));
  });
}

/** Open requests for one page, for its owner. Empty for anyone else who can view it. */
export async function listMyPageRequests(
  database: Database,
  actor: Actor | null,
  pageId: string,
) {
  return withTransaction(database, async (tx) => {
    const { user, page } = await requirePagePermission(tx, actor, pageId, "page.view");
    if (page.ownerUserId !== user.id) return [];
    return tx
      .select(summary)
      .from(accessRequests)
      .innerJoin(users, eq(users.id, accessRequests.requesterUserId))
      .where(
        and(
          eq(accessRequests.pageId, page.id),
          eq(accessRequests.status, "open"),
          eq(users.status, "active"),
        ),
      )
      .orderBy(asc(accessRequests.createdAt), asc(accessRequests.id));
  });
}

/** For the space's admins and the page's owner. */
export async function dismissAccessRequest(
  database: Database,
  actor: Actor | null,
  requestId: string,
): Promise<void> {
  await withTransaction(database, async (tx) => {
    const user = await requireUser(tx, actor);
    const [found] = await tx
      .select({ request: accessRequests, page: pages })
      .from(accessRequests)
      .innerJoin(pages, eq(pages.id, accessRequests.pageId))
      .where(
        and(
          eq(accessRequests.id, requestId),
          eq(accessRequests.status, "open"),
          eq(pages.organizationId, user.organizationId),
          isNull(pages.trashedAt),
        ),
      )
      .for("update", { of: accessRequests });
    if (!found) throw new AppError("not_found");
    const { page, request } = found;

    const administers = (await getSpacePermissions(tx, user.id, page.spaceId)).has(
      "space.administer",
    );
    const owns =
      page.ownerUserId === user.id &&
      (await getPagePermissions(tx, user.id, page.id)).has("page.view");
    if (!administers && !owns) throw new AppError("not_found");

    await tx
      .update(accessRequests)
      .set({ status: "dismissed", closedByUserId: user.id })
      .where(eq(accessRequests.id, request.id));
    await auditPage(tx, actor!, page, "pages.access-request-dismissed", {
      userId: request.requesterUserId,
    });
  });
}
