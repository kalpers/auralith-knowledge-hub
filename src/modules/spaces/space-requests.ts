import { and, desc, eq, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { Database } from "@/db";
import { files, pages, sbus, spaceRequests, spaces, users } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import { withTransaction, type Transaction } from "@/infrastructure/transactions/with-transaction";
import type { AuditDetails, AuditEventName } from "@/modules/auditing/audit-event-definitions";
import { writeAuditEvent } from "@/modules/auditing/write-audit-event";
import { requireUser, type Actor, type AuthorizedUser } from "@/modules/permissions/authorize";
import { pageFilter } from "@/modules/permissions/page-access";
import { getSbuPermissions, requireSbuPermission, sbusWith } from "@/modules/permissions/sbu-access";
import { requireSpacePermission } from "@/modules/permissions/space-access";

import { nextStatus, type RequestStep, type SpaceRequestRow } from "./space-request-rules";

export type { SpaceRequestRow };

const OPEN = ["waiting-target", "waiting-organization"] as const;
const CLOSED_SHOWN = 20;

type SpaceEvent = Extract<AuditEventName, `spaces.${string}`>;

export async function auditRequest<E extends SpaceEvent>(
  tx: Transaction,
  actor: Actor,
  request: { organizationId: string; spaceId: string; fromSbuId: string | null },
  event: E,
  details: AuditDetails<E>,
): Promise<void> {
  await writeAuditEvent(tx, {
    organizationId: request.organizationId,
    event,
    actor: { type: "user", userId: actor.userId },
    target: { type: "space", id: request.spaceId },
    sbuId: request.fromSbuId,
    details,
    requestId: actor.requestId,
  });
}

/** An SBU in the actor's organization. SBU names are visible to everyone, so none is hidden. */
export async function requireSbu(tx: Transaction, user: AuthorizedUser, sbuId: string) {
  const [sbu] = await tx
    .select()
    .from(sbus)
    .where(and(eq(sbus.id, sbuId), eq(sbus.organizationId, user.organizationId)));
  if (!sbu) throw new AppError("not_found");
  return sbu;
}

/** What the actor may do with a request, worked out from their permissions. */
async function stepsFor(
  tx: Transaction,
  user: AuthorizedUser,
  request: SpaceRequestRow,
): Promise<Set<RequestStep>> {
  const target = await getSbuPermissions(tx, user, request.toSbuId);
  const source = request.fromSbuId ? await getSbuPermissions(tx, user, request.fromSbuId) : new Set();
  const organization = user.permissions.has("spaces.manage") && request.kind === "move";
  const steps = new Set<RequestStep>();
  const add = (step: RequestStep, allowed: boolean) => {
    if (allowed && nextStatus(request, step)) steps.add(step);
  };
  const targetAdmin = target.has("sbu.manage-spaces");
  add("approve", targetAdmin);
  add("accept", targetAdmin);
  add("decline", targetAdmin || organization);
  add(
    "cancel",
    request.requestedByUserId === user.id ||
      (request.kind === "move" && source.has("sbu.manage-spaces")),
  );
  add("carry-out", organization);
  return steps;
}

/**
 * A request the actor takes part in: they asked, administer either SBU, or carry out moves.
 * Anyone else gets not found, the same as for a missing one. Locks it for changes.
 */
export async function requireRequest(
  tx: Transaction,
  actor: Actor | null,
  requestId: string,
  step?: RequestStep,
): Promise<{ user: AuthorizedUser; request: SpaceRequestRow; steps: Set<RequestStep> }> {
  const user = await requireUser(tx, actor);
  const query = tx.select().from(spaceRequests).where(eq(spaceRequests.id, requestId)).$dynamic();
  const [request] = step ? await query.for("update") : await query;
  if (!request || request.organizationId !== user.organizationId) throw new AppError("not_found");
  const steps = await stepsFor(tx, user, request);
  const party =
    steps.size > 0 ||
    request.requestedByUserId === user.id ||
    (await isParty(tx, user, request));
  if (!party) throw new AppError("not_found");
  if (step && !steps.has(step)) {
    // A request that has moved on can't take this step any more.
    if (!nextStatus(request, step)) throw new AppError("conflict");
    throw new AppError("forbidden");
  }
  return { user, request, steps };
}

async function isParty(tx: Transaction, user: AuthorizedUser, request: SpaceRequestRow) {
  if (request.kind === "move" && user.permissions.has("spaces.manage")) return true;
  for (const sbuId of [request.fromSbuId, request.toSbuId]) {
    if (sbuId && (await getSbuPermissions(tx, user, sbuId)).has("sbu.manage-spaces")) return true;
  }
  return false;
}

/** Moves a request on to its next status, or closes it. */
export async function advance(
  tx: Transaction,
  actor: Actor,
  request: SpaceRequestRow,
  step: RequestStep,
  values: { name?: string; copySpaceId?: string } = {},
): Promise<void> {
  const status = nextStatus(request, step);
  if (!status) throw new AppError("conflict");
  const closing = status === "done" || status === "declined" || status === "cancelled";
  await tx
    .update(spaceRequests)
    .set({
      status,
      ...(values.name ? { name: values.name } : {}),
      ...(step === "approve" ? { approvedByUserId: actor.userId, approvedAt: sql`now()` } : {}),
      ...(closing ? { closedByUserId: actor.userId, closedAt: sql`now()` } : {}),
      ...(values.copySpaceId ? { copySpaceId: values.copySpaceId } : {}),
      version: sql`${spaceRequests.version} + 1`,
    })
    .where(eq(spaceRequests.id, request.id));
}

/**
 * An admin of a space's SBU asks to move it to another SBU (1.6, D16). That counts as the source's
 * approval. Someone who also administers the target approves both at once.
 */
export async function requestSpaceMove(
  database: Database,
  actor: Actor | null,
  input: { spaceId: string; toSbuId: string; name: string },
): Promise<string> {
  return withTransaction(database, async (tx) => {
    const { user, space } = await requireSpacePermission(tx, actor, input.spaceId, "space.view", {
      lock: true,
    });
    if (space.type !== "sbu" || !space.sbuId) throw new AppError("forbidden");
    await requireSbuPermission(tx, actor, space.sbuId, "sbu.manage-spaces");
    const target = await requireSbu(tx, user, input.toSbuId);
    if (target.id === space.sbuId) throw new AppError("validation_failed");
    if (space.status !== "active") throw new AppError("conflict");
    const [open] = await tx
      .select({ id: spaceRequests.id })
      .from(spaceRequests)
      .where(
        and(
          eq(spaceRequests.spaceId, space.id),
          eq(spaceRequests.kind, "move"),
          inArray(spaceRequests.status, [...OPEN]),
        ),
      );
    if (open) throw new AppError("conflict");

    const [request] = await tx
      .insert(spaceRequests)
      .values({
        organizationId: space.organizationId,
        kind: "move",
        spaceId: space.id,
        fromSbuId: space.sbuId,
        toSbuId: target.id,
        name: input.name,
        status: "waiting-target",
        requestedByUserId: user.id,
      })
      .returning();
    await auditRequest(tx, actor!, request, "spaces.move-requested", {
      spaceRequestId: request.id,
      toSbuId: target.id,
    });
    if ((await getSbuPermissions(tx, user, target.id)).has("sbu.manage-spaces")) {
      await advance(tx, actor!, request, "approve");
      await auditRequest(tx, actor!, request, "spaces.move-approved", { spaceRequestId: request.id });
    }
    return request.id;
  });
}

/** An admin of the target SBU approves a move, and may change the space's name there (D19). */
export async function approveSpaceMove(
  database: Database,
  actor: Actor | null,
  input: { requestId: string; name?: string },
): Promise<void> {
  await withTransaction(database, async (tx) => {
    const { request } = await requireRequest(tx, actor, input.requestId, "approve");
    await advance(tx, actor!, request, "approve", { name: input.name });
    await auditRequest(tx, actor!, request, "spaces.move-approved", { spaceRequestId: request.id });
  });
}

/** The target SBU's admins, or for a move an organization admin, say no. */
export async function declineSpaceRequest(
  database: Database,
  actor: Actor | null,
  requestId: string,
): Promise<void> {
  await withTransaction(database, async (tx) => {
    const { request } = await requireRequest(tx, actor, requestId, "decline");
    await advance(tx, actor!, request, "decline");
    await auditRequest(
      tx,
      actor!,
      request,
      request.kind === "move" ? "spaces.move-declined" : "spaces.copy-declined",
      { spaceRequestId: request.id },
    );
  });
}

/** The person who asked, or for a move an admin of the space's SBU, withdraws it. */
export async function cancelSpaceRequest(
  database: Database,
  actor: Actor | null,
  requestId: string,
): Promise<void> {
  await withTransaction(database, async (tx) => {
    const { request } = await requireRequest(tx, actor, requestId, "cancel");
    await advance(tx, actor!, request, "cancel");
    await auditRequest(
      tx,
      actor!,
      request,
      request.kind === "move" ? "spaces.move-cancelled" : "spaces.copy-cancelled",
      { spaceRequestId: request.id },
    );
  });
}

/** Pages and files a space move or copy would take. A copy takes what its asker can view. */
async function sizeOf(tx: Transaction, request: SpaceRequestRow) {
  const inSpace = and(eq(pages.spaceId, request.spaceId), isNull(pages.trashedAt));
  const scope: SQL | undefined =
    request.kind === "copy"
      ? and(inSpace, pageFilter(request.requestedByUserId, "page.view", request.spaceId))
      : inSpace;
  const [row] = await tx
    .select({
      pages: sql<number>`count(*)::int`,
      files: sql<number>`(select count(*)::int from ${files} f where f.page_id in (select ${pages.id} from ${pages} where ${scope}) and f.trashed_at is null)`,
    })
    .from(pages)
    .where(scope);
  return row;
}

const owner = alias(users, "space_owner");
const asker = alias(users, "asker");
const fromSbu = alias(sbus, "from_sbu");
const toSbu = alias(sbus, "to_sbu");
const spaceName = sql<string>`coalesce(${spaces.name}, ${owner.name} || ' (personal space)')`;

/**
 * The requests the actor takes part in (D20): open ones, then the last few closed. Names of spaces
 * and SBUs, the asker and counts only, never page titles (C2).
 */
export async function listSpaceRequests(database: Database, actor: Actor | null) {
  return withTransaction(database, async (tx) => {
    const user = await requireUser(tx, actor);
    const adminOf = sbusWith(user, "sbu.manage-spaces");
    const involved = or(
      eq(spaceRequests.requestedByUserId, user.id),
      inArray(spaceRequests.toSbuId, adminOf),
      inArray(spaceRequests.fromSbuId, adminOf),
      user.permissions.has("spaces.manage") ? eq(spaceRequests.kind, "move") : undefined,
    );
    const rows = await tx
      .select({
        request: spaceRequests,
        spaceName,
        fromSbuName: fromSbu.name,
        toSbuName: toSbu.name,
        askedBy: asker.name,
      })
      .from(spaceRequests)
      .innerJoin(spaces, eq(spaces.id, spaceRequests.spaceId))
      .leftJoin(owner, eq(owner.id, spaces.ownerUserId))
      .leftJoin(fromSbu, eq(fromSbu.id, spaceRequests.fromSbuId))
      .innerJoin(toSbu, eq(toSbu.id, spaceRequests.toSbuId))
      .innerJoin(asker, eq(asker.id, spaceRequests.requestedByUserId))
      .where(and(eq(spaceRequests.organizationId, user.organizationId), involved))
      .orderBy(desc(spaceRequests.requestedAt), desc(spaceRequests.id));
    const open = rows.filter(({ request }) => (OPEN as readonly string[]).includes(request.status));
    const closed = rows.filter((row) => !open.includes(row)).slice(0, CLOSED_SHOWN);
    const listed = [];
    for (const row of [...open, ...closed]) {
      const isOpen = open.includes(row);
      listed.push({
        id: row.request.id,
        kind: row.request.kind,
        status: row.request.status,
        open: isOpen,
        spaceId: row.request.spaceId,
        // A space being deleted is no longer named.
        spaceName: row.spaceName,
        fromSbuName: row.fromSbuName,
        toSbuName: row.toSbuName,
        name: row.request.name,
        askedBy: row.askedBy,
        requestedAt: row.request.requestedAt,
        closedAt: row.request.closedAt,
        copySpaceId: row.request.copySpaceId,
        ...(isOpen ? await sizeOf(tx, row.request) : { pages: null, files: null }),
        steps: isOpen ? [...(await stepsFor(tx, user, row.request))] : [],
      });
    }
    return listed;
  });
}

/** How many requests wait for the actor to approve, accept or carry out, for the header. */
export async function countWaitingRequests(database: Database, actor: Actor | null): Promise<number> {
  return withTransaction(database, async (tx) => {
    const user = await requireUser(tx, actor);
    const adminOf = sbusWith(user, "sbu.manage-spaces");
    const [row] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(spaceRequests)
      .where(
        and(
          eq(spaceRequests.organizationId, user.organizationId),
          or(
            and(eq(spaceRequests.status, "waiting-target"), inArray(spaceRequests.toSbuId, adminOf)),
            user.permissions.has("spaces.manage")
              ? eq(spaceRequests.status, "waiting-organization")
              : undefined,
          ),
        ),
      );
    return row.count;
  });
}
