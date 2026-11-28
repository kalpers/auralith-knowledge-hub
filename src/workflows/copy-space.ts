import { and, asc, eq, isNull } from "drizzle-orm";

import type { Database } from "@/db";
import { pages, sbus, spaceRequests, spaces, templates, users } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import { runIdempotent } from "@/infrastructure/idempotency/run-idempotent";
import { withTransaction, type Transaction } from "@/infrastructure/transactions/with-transaction";
import { copyPageRow, publishCopy } from "@/modules/pages/pages";
import { keepViewSets, loadViewSets } from "@/modules/pages/restriction-sets";
import type { Actor } from "@/modules/permissions/authorize";
import { lockSpaces, pageFilter } from "@/modules/permissions/page-access";
import { getSbuPermissions } from "@/modules/permissions/sbu-access";
import { getSpacePermissions, requireSpacePermission } from "@/modules/permissions/space-access";
import {
  advance,
  auditRequest,
  requireRequest,
  requireSbu,
  type SpaceRequestRow,
} from "@/modules/spaces/space-requests";
import { insertSbuSpace } from "@/modules/spaces/space-rows";

import { planSpaceCopy } from "./copy-rules";

export const MAX_SPACE_COPY_PAGES = 2_000;
export const COPY_NOTE = "Copied from another space";

/** The space holds more pages than one copy takes (D24). */
export class SpaceTooLargeError extends AppError {
  constructor(readonly pages: number) {
    super("validation_failed");
  }
}

/**
 * Someone who can export a space asks to copy it into an SBU, under a new name (1.10, D21). An
 * archived space can be copied. If they administer the target SBU, it is copied at once.
 */
export async function requestSpaceCopy(
  database: Database,
  actor: Actor | null,
  input: { spaceId: string; toSbuId: string; name: string; key: string },
): Promise<{ requestId: string; copySpaceId?: string }> {
  return withTransaction(database, async (tx) => {
    const authorize = async () => {
      const { user, space } = await requireSpacePermission(tx, actor, input.spaceId, "space.export", {
        lock: true,
      });
      return { user, space, sbu: await requireSbu(tx, user, input.toSbuId) };
    };
    const { user } = await authorize();
    const result = await runIdempotent(tx, {
      organizationId: user.organizationId,
      actorUserId: user.id,
      operation: "spaces.copy-request",
      key: input.key,
      input: { spaceId: input.spaceId, toSbuId: input.toSbuId, name: input.name },
      authorize: async () => void (await authorize()),
      execute: async (): Promise<Record<string, string>> => {
        const { space, sbu } = await authorize();
        const [request] = await tx
          .insert(spaceRequests)
          .values({
            organizationId: space.organizationId,
            kind: "copy",
            spaceId: space.id,
            fromSbuId: space.sbuId,
            toSbuId: sbu.id,
            name: input.name,
            status: "waiting-target",
            requestedByUserId: user.id,
          })
          .returning();
        await auditRequest(tx, actor!, request, "spaces.copy-requested", {
          spaceRequestId: request.id,
          toSbuId: sbu.id,
        });
        if (!(await getSbuPermissions(tx, user, sbu.id)).has("sbu.manage-spaces")) {
          return { requestId: request.id };
        }
        await tx.select({ id: sbus.id }).from(sbus).where(eq(sbus.id, sbu.id)).for("no key update");
        const copySpaceId = await copySpace(tx, actor!, request, input.name);
        return { requestId: request.id, copySpaceId };
      },
    });
    return result as { requestId: string; copySpaceId?: string };
  });
}

/** An admin of the target SBU accepts a copy, and may change its name (D21). */
export async function acceptSpaceCopy(
  database: Database,
  actor: Actor | null,
  input: { requestId: string; name?: string; key: string },
): Promise<{ copySpaceId: string }> {
  return withTransaction(database, async (tx) => {
    const { request: found } = await requireRequest(tx, actor, input.requestId);
    await lockSpaces(tx, [found.spaceId]);
    // A repeat of an acceptance already made finds the request done. Taking part in it is enough
    // to be told where the copy is.
    const authorize = async () => {
      const { user, request } = await requireRequest(tx, actor, input.requestId);
      if (request.status === "done") return user;
      return (await requireRequest(tx, actor, input.requestId, "accept")).user;
    };
    const user = await authorize();
    return runIdempotent(tx, {
      organizationId: user.organizationId,
      actorUserId: user.id,
      operation: "spaces.copy-accept",
      key: input.key,
      input: { requestId: input.requestId, name: input.name ?? null },
      authorize: async () => void (await authorize()),
      execute: async () => {
        const { request } = await requireRequest(tx, actor, input.requestId, "accept");
        await tx
          .select({ id: sbus.id })
          .from(sbus)
          .where(eq(sbus.id, request.toSbuId))
          .for("no key update");
        return { copySpaceId: await copySpace(tx, actor!, request, input.name ?? request.name) };
      },
    });
  });
}

/**
 * Makes the new space and copies into it what the asker can view now (D22): published pages as
 * version 1, pages never published as drafts, their files, labels and view restrictions, and the
 * space's templates. Pages are owned and published by the asker. The target SBU is locked.
 */
async function copySpace(
  tx: Transaction,
  actor: Actor,
  request: SpaceRequestRow,
  name: string,
): Promise<string> {
  const [asker] = await tx
    .select({ id: users.id, status: users.status })
    .from(users)
    .where(eq(users.id, request.requestedByUserId));
  // Checked again: the asker may have left, or lost export, since asking.
  const mayExport =
    asker.status === "active" &&
    (await getSpacePermissions(tx, asker.id, request.spaceId)).has("space.export");
  if (!mayExport) throw new AppError("conflict");

  const [source] = await tx.select().from(spaces).where(eq(spaces.id, request.spaceId));
  const visible = await tx
    .select()
    .from(pages)
    .where(
      and(
        eq(pages.spaceId, source.id),
        isNull(pages.trashedAt),
        pageFilter(asker.id, "page.view", source.id),
      ),
    )
    .orderBy(asc(pages.position), asc(pages.id));
  const plan = planSpaceCopy(visible);
  if (plan.length > MAX_SPACE_COPY_PAGES) throw new SpaceTooLargeError(plan.length);

  const [sbu] = await tx.select().from(sbus).where(eq(sbus.id, request.toSbuId));
  const copy = await insertSbuSpace(tx, actor, sbu, { name, description: source.description });
  const author: Actor = { ...actor, userId: asker.id };
  const copies = new Map<string, string>();
  for (const page of plan) {
    const parentId = page.parentId ? copies.get(page.parentId)! : null;
    const id = await copyPageRow(tx, author, page, copy.id, parentId);
    copies.set(page.id, id);
    await keepViewSets(tx, id, await loadViewSets(tx, [page.id]));
    if (page.currentVersion !== null) await publishCopy(tx, author, { pageId: id, note: COPY_NOTE });
  }
  await copyTemplates(tx, actor, source.id, copy.id);

  await advance(tx, actor, request, "accept", { name, copySpaceId: copy.id });
  await auditRequest(tx, actor, request, "spaces.copy-accepted", {
    spaceRequestId: request.id,
    copySpaceId: copy.id,
  });
  await auditRequest(
    tx,
    actor,
    { ...request, spaceId: copy.id, fromSbuId: request.toSbuId },
    "spaces.copied",
    { spaceRequestId: request.id, fromSpaceId: source.id, pages: plan.length },
  );
  return copy.id;
}

async function copyTemplates(
  tx: Transaction,
  actor: Actor,
  fromSpaceId: string,
  toSpaceId: string,
): Promise<void> {
  const rows = await tx.select().from(templates).where(eq(templates.spaceId, fromSpaceId));
  if (rows.length === 0) return;
  await tx.insert(templates).values(
    rows.map((row) => ({
      organizationId: row.organizationId,
      scope: "space" as const,
      spaceId: toSpaceId,
      name: row.name,
      description: row.description,
      content: row.content,
      schemaVersion: row.schemaVersion,
      createdByUserId: actor.userId,
      updatedByUserId: actor.userId,
    })),
  );
}

