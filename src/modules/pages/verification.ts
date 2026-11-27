import { and, eq, isNull, lte, ne, or, sql } from "drizzle-orm";

import type { Database } from "@/db";
import { pages, spaces, users } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import { writeOutboxEvent } from "@/infrastructure/outbox/write-outbox-event";
import { withTransaction, type Transaction } from "@/infrastructure/transactions/with-transaction";
import { addNotification, notificationEventDefinitions } from "@/modules/notifications/notification-events";
import type { Actor } from "@/modules/permissions/authorize";
import { getPagePermissions, requirePagePermission, type PageRow } from "@/modules/permissions/page-access";

import { auditPage } from "./page-audit";
import {
  addDays,
  defaultValidUntil,
  isAllowedValidUntil,
  REMINDER_DAYS,
  utcToday,
  validUntilRange,
  verificationState,
  type VerificationState,
} from "./verification-rules";

// Verification is page information, not content (C2). It never makes a version, and publishing
// never changes it (2.14).

export type ShownVerification = {
  state: VerificationState | null;
  by: string | null;
  at: Date | null;
  validUntil: string | null;
  reason: string | null;
};

/** As a reader of the page sees it. */
export async function loadVerification(tx: Transaction, page: PageRow): Promise<ShownVerification> {
  const [by] = page.verifiedByUserId
    ? await tx.select({ name: users.name }).from(users).where(eq(users.id, page.verifiedByUserId))
    : [];
  return {
    state: verificationState(page, utcToday()),
    by: by?.name ?? null,
    at: page.verificationChangedAt,
    validUntil: page.validUntil,
    reason: page.outdatedReason,
  };
}

/** For the Verify screen. Only people who can edit the page see it (D2). */
export async function getVerification(
  database: Database,
  actor: Actor | null,
  pageId: string,
) {
  return withTransaction(database, async (tx) => {
    const { user, page } = await requirePagePermission(tx, actor, pageId, "page.edit");
    const [owner] = await tx
      .select({ id: users.id, name: users.name, status: users.status })
      .from(users)
      .where(eq(users.id, page.ownerUserId));
    const today = utcToday();
    const ownerCanEdit =
      owner.status === "active" && (await getPagePermissions(tx, owner.id, page.id)).has("page.edit");
    return {
      verification: await loadVerification(tx, page),
      owner: { id: owner.id, name: owner.name, canEdit: ownerCanEdit },
      me: { id: user.id, name: user.name },
      defaultValidUntil: defaultValidUntil(today),
      range: validUntilRange(today),
    };
  });
}

/** An active person in the organization who can edit the page. Anyone else is refused alike. */
async function requireOwner(tx: Transaction, page: PageRow, userId: string): Promise<void> {
  const [person] = await tx
    .select({ id: users.id })
    .from(users)
    .where(
      and(
        eq(users.id, userId),
        eq(users.organizationId, page.organizationId),
        eq(users.status, "active"),
      ),
    )
    .for("share");
  if (!person || !(await getPagePermissions(tx, person.id, page.id)).has("page.edit")) {
    throw new AppError("validation_failed");
  }
}

/** Sets the verifier, the valid-to date and the owner (2.14, C1, D3). */
export async function verifyPage(
  database: Database,
  actor: Actor | null,
  input: { pageId: string; validUntil: string; ownerUserId?: string },
): Promise<void> {
  await withTransaction(database, async (tx) => {
    const { user, page } = await requirePagePermission(tx, actor, input.pageId, "page.edit", {
      lock: "page",
    });
    if (page.currentVersion === null) throw new AppError("conflict");
    if (!isAllowedValidUntil(input.validUntil, utcToday())) throw new AppError("validation_failed");
    // Kept or new, the owner must be able to edit, or nobody would be reminded (C1, D6).
    const ownerUserId = input.ownerUserId ?? page.ownerUserId;
    await requireOwner(tx, page, ownerUserId);

    await tx
      .update(pages)
      .set({
        verificationStatus: "verified",
        verifiedByUserId: user.id,
        verificationChangedAt: sql`now()`,
        validUntil: input.validUntil,
        outdatedReason: null,
        ownerUserId,
      })
      .where(eq(pages.id, page.id));
    await auditPage(tx, actor!, page, "pages.verified", { validUntil: input.validUntil });
    if (ownerUserId !== page.ownerUserId) {
      await auditPage(tx, actor!, page, "pages.owner-changed", {
        fromUserId: page.ownerUserId,
        toUserId: ownerUserId,
      });
    }
  });
}

export async function markPageOutdated(
  database: Database,
  actor: Actor | null,
  input: { pageId: string; reason: string | null },
): Promise<void> {
  await withTransaction(database, async (tx) => {
    const { user, page } = await requirePagePermission(tx, actor, input.pageId, "page.edit", {
      lock: "page",
    });
    if (page.currentVersion === null) throw new AppError("conflict");
    await tx
      .update(pages)
      .set({
        verificationStatus: "outdated",
        verifiedByUserId: user.id,
        verificationChangedAt: sql`now()`,
        validUntil: null,
        outdatedReason: input.reason,
      })
      .where(eq(pages.id, page.id));
    await auditPage(tx, actor!, page, "pages.marked-outdated", {});
  });
}

export async function clearVerification(
  database: Database,
  actor: Actor | null,
  input: { pageId: string },
): Promise<void> {
  await withTransaction(database, async (tx) => {
    const { page } = await requirePagePermission(tx, actor, input.pageId, "page.edit", {
      lock: "page",
    });
    if (page.verificationStatus === null) return;
    await tx
      .update(pages)
      .set({
        verificationStatus: null,
        verifiedByUserId: null,
        verificationChangedAt: null,
        validUntil: null,
        outdatedReason: null,
      })
      .where(eq(pages.id, page.id));
    await auditPage(tx, actor!, page, "pages.verification-cleared", {});
  });
}

const REMINDER_BATCH = 200;

/**
 * For the hourly work: marks each page due as reminded for its date and queues the notice, in one
 * transaction per page. Whether anyone is told is decided at delivery (D6).
 */
export async function queueVerificationReminders(
  database: Database,
  options: { today?: string } = {},
): Promise<number> {
  const today = options.today ?? utcToday();
  const due = and(
    eq(pages.verificationStatus, "verified"),
    lte(pages.validUntil, addDays(today, REMINDER_DAYS)),
    or(isNull(pages.remindedFor), ne(pages.remindedFor, pages.validUntil)),
    isNull(pages.trashedAt),
  );
  const found = await database
    .select({ id: pages.id })
    .from(pages)
    .innerJoin(spaces, eq(spaces.id, pages.spaceId))
    .where(and(due, eq(spaces.status, "active")))
    .orderBy(pages.validUntil, pages.id)
    .limit(REMINDER_BATCH);
  let queued = 0;
  for (const { id } of found) {
    queued += await withTransaction(database, async (tx) => {
      const [page] = await tx
        .select()
        .from(pages)
        .where(and(eq(pages.id, id), due))
        .for("no key update", { skipLocked: true });
      if (!page?.validUntil) return 0;
      await tx.update(pages).set({ remindedFor: page.validUntil }).where(eq(pages.id, page.id));
      await writeOutboxEvent(tx, notificationEventDefinitions, {
        organizationId: page.organizationId,
        event: "notifications.verification-due",
        payload: { pageId: page.id, validUntil: page.validUntil },
      });
      return 1;
    });
  }
  return queued;
}

/** Tells the owner, if the page is still due for that date and they can still edit it. */
export async function announceVerificationDue(
  tx: Transaction,
  event: { id: string; pageId: string; validUntil: string },
  emailEnabled: boolean,
): Promise<void> {
  const [page] = await tx
    .select()
    .from(pages)
    .innerJoin(spaces, eq(spaces.id, pages.spaceId))
    .where(eq(pages.id, event.pageId))
    .for("no key update", { of: pages });
  if (!page || page.pages.trashedAt || page.spaces.status !== "active") return;
  const { verificationStatus, validUntil, ownerUserId, verifiedByUserId } = page.pages;
  if (verificationStatus !== "verified" || validUntil !== event.validUntil || !verifiedByUserId) return;
  const [owner] = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, ownerUserId), eq(users.status, "active")))
    .for("share");
  if (!owner) return;
  if (!(await getPagePermissions(tx, owner.id, page.pages.id)).has("page.edit")) return;
  await addNotification(
    tx,
    {
      organizationId: page.pages.organizationId,
      userId: owner.id,
      kind: "verification_due",
      pageId: page.pages.id,
      actorUserId: verifiedByUserId,
      sourceEventId: event.id,
    },
    emailEnabled,
  );
}
