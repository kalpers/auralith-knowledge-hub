import { and, asc, count, eq, isNull, ne, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { Database } from "@/db";
import { accessRequests, pages, users } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import { withTransaction, type Transaction } from "@/infrastructure/transactions/with-transaction";
import { addNotification } from "@/modules/notifications/notification-events";
import { requireUser, type Actor } from "@/modules/permissions/authorize";
import {
  getPagePermissions,
  pageFilter,
  requirePagePermission,
  type PageRow,
} from "@/modules/permissions/page-access";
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
  input: { spaceId: string; slug: string; note: string; emailEnabled: boolean },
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
    if ((await openRequests(tx, user.id)) >= MAX_OPEN_REQUESTS) return;
    const request = { requesterUserId: user.id, askedByUserId: null, note: input.note };
    if (await addRequest(tx, page, request, input.emailEnabled)) {
      await auditPage(tx, actor!, page, "pages.access-requested", {});
    }
  });
}

/** Those a person made, for themselves or someone else. */
async function openRequests(tx: Transaction, userId: string): Promise<number> {
  const [open] = await tx
    .select({ total: count() })
    .from(accessRequests)
    .where(
      and(
        sql`coalesce(${accessRequests.askedByUserId}, ${accessRequests.requesterUserId}) = ${userId}`,
        eq(accessRequests.status, "open"),
      ),
    );
  return open.total;
}

/** Adds a request and tells those who can act on it. False when the person has one open. */
async function addRequest(
  tx: Transaction,
  page: PageRow,
  request: { requesterUserId: string; askedByUserId: string | null; note: string },
  emailEnabled: boolean,
): Promise<boolean> {
  const { requesterUserId, askedByUserId } = request;
  const [created] = await tx
    .insert(accessRequests)
    .values({ organizationId: page.organizationId, pageId: page.id, ...request })
    .onConflictDoNothing()
    .returning({ id: accessRequests.id });
  if (!created) return false;

  // The owner is asked only when the space allows it and a restriction is in the way (Phase 4, C5).
  const restricted = (await getSpacePermissions(tx, requesterUserId, page.spaceId)).has(
    "space.view",
  );
  const askable = await tx
    .select({ id: users.id })
    .from(users)
    .where(
      and(
        eq(users.organizationId, page.organizationId),
        eq(users.status, "active"),
        ne(users.id, requesterUserId),
        askedByUserId ? ne(users.id, askedByUserId) : undefined,
        or(
          restricted ? eq(users.id, page.ownerUserId) : undefined,
          sql`exists (select 1 from ${spaceAccess(sql`users.id`)} a where a.space_id = ${page.spaceId} and a.permission = 'space.administer')`,
        ),
      ),
    );
  for (const person of askable) {
    await addNotification(
      tx,
      {
        organizationId: page.organizationId,
        userId: person.id,
        kind: "access_requested",
        pageId: page.id,
        actorUserId: askedByUserId ?? requesterUserId,
        accessRequestId: created.id,
      },
      emailEnabled,
    );
  }
  return true;
}

/**
 * Asks for access for someone who was shared a page they can't view (9.1). Nothing changes when they
 * have access or a request is open. A conflict when the actor has too many open.
 */
export async function requestAccessFor(
  database: Database,
  actor: Actor | null,
  input: { pageId: string; userId: string; emailEnabled: boolean },
): Promise<void> {
  await withTransaction(database, async (tx) => {
    const { user, page } = await requirePagePermission(tx, actor, input.pageId, "page.view");
    const [person] = await tx
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          eq(users.id, input.userId),
          eq(users.organizationId, user.organizationId),
          eq(users.status, "active"),
        ),
      );
    if (!person) throw new AppError("not_found");
    if ((await getPagePermissions(tx, person.id, page.id)).has("page.view")) return;
    if ((await openRequests(tx, user.id)) >= MAX_OPEN_REQUESTS) throw new AppError("conflict");
    const request = { requesterUserId: person.id, askedByUserId: user.id, note: "" };
    if (await addRequest(tx, page, request, input.emailEnabled)) {
      await auditPage(tx, actor!, page, "pages.access-requested-for", { userId: person.id });
    }
  });
}

const askedBy = alias(users, "asked_by");

const summary = {
  id: accessRequests.id,
  pageId: accessRequests.pageId,
  requester: users.name,
  requesterEmail: users.email,
  askedBy: askedBy.name,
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
      .leftJoin(askedBy, eq(askedBy.id, accessRequests.askedByUserId))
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
      .leftJoin(askedBy, eq(askedBy.id, accessRequests.askedByUserId))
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
