import { and, eq, or, type SQL } from "drizzle-orm";

import { templates } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import type { Transaction } from "@/infrastructure/transactions/with-transaction";

import { requirePermission, requireUser, type Actor, type AuthorizedUser } from "./authorize";
import { requireSbuPermission } from "./sbu-access";
import { requireSpacePermission, type AuthorizedSpace } from "./space-access";

export type TemplateTarget =
  | { scope: "organization" }
  | { scope: "sbu"; sbuId: string }
  | { scope: "space"; spaceId: string };

export type TemplateRow = typeof templates.$inferSelect;

export function targetOf(row: TemplateRow): TemplateTarget {
  if (row.scope === "sbu") return { scope: "sbu", sbuId: row.sbuId! };
  if (row.scope === "space") return { scope: "space", spaceId: row.spaceId! };
  return { scope: "organization" };
}

/**
 * Who may change a scope's templates (11.1, D14): organization admins for the organization, SBU
 * admins for their SBU, and space admins for their space while it is active. Gives the SBU to
 * audit under.
 */
export async function requireTemplateManager(
  tx: Transaction,
  actor: Actor | null,
  target: TemplateTarget,
  options: { lock?: boolean } = {},
): Promise<{ user: AuthorizedUser; sbuId: string | null }> {
  switch (target.scope) {
    case "organization":
      return { user: await requirePermission(tx, actor, "templates.manage"), sbuId: null };
    case "sbu": {
      const { user, sbu } = await requireSbuPermission(tx, actor, target.sbuId, "sbu.manage-templates", options);
      return { user, sbuId: sbu.id };
    }
    case "space": {
      const { user, space } = await requireSpacePermission(
        tx,
        actor,
        target.spaceId,
        "space.manage-templates",
        options,
      );
      return { user, sbuId: space.sbuId };
    }
  }
}

/** A template its scope's managers may change. Missing and not managed look the same. */
export async function requireManagedTemplate(
  tx: Transaction,
  actor: Actor | null,
  templateId: string,
  options: { lock?: boolean } = {},
): Promise<{ user: AuthorizedUser; template: TemplateRow; sbuId: string | null }> {
  const user = await requireUser(tx, actor);
  const [found] = await tx
    .select()
    .from(templates)
    .where(and(eq(templates.id, templateId), eq(templates.organizationId, user.organizationId)));
  if (!found) throw new AppError("not_found");
  let managed;
  try {
    managed = await requireTemplateManager(tx, actor, targetOf(found), options);
  } catch (error) {
    if (error instanceof AppError && (error.code === "forbidden" || error.code === "not_found")) {
      throw new AppError("not_found");
    }
    throw error;
  }
  const query = tx.select().from(templates).where(eq(templates.id, templateId)).$dynamic();
  const [template] = options.lock ? await query.for("update") : [found];
  if (!template) throw new AppError("not_found");
  return { ...managed, template };
}

/**
 * Making a page in a space offers that space's templates, its SBU's and the organization's (D15).
 * Needs edit permission in the space, as making a page there does.
 */
export async function requireTemplateUse(
  tx: Transaction,
  actor: Actor | null,
  spaceId: string,
): Promise<AuthorizedSpace & { usable: SQL }> {
  const authorized = await requireSpacePermission(tx, actor, spaceId, "space.edit");
  const { space } = authorized;
  const usable = and(
    eq(templates.organizationId, space.organizationId),
    or(
      eq(templates.scope, "organization"),
      space.sbuId ? and(eq(templates.scope, "sbu"), eq(templates.sbuId, space.sbuId)) : undefined,
      and(eq(templates.scope, "space"), eq(templates.spaceId, space.id)),
    ),
  )!;
  return { ...authorized, usable };
}
