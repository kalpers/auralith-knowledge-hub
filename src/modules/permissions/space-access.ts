import { eq, sql, type SQL } from "drizzle-orm";

import { spaces } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import type { Transaction } from "@/infrastructure/transactions/with-transaction";

import { requireUser, type Actor, type AuthorizedUser } from "./authorize";
import {
  ARCHIVED_PERMISSIONS,
  IMPLIED_PERMISSIONS,
  type SpacePermission,
} from "./space-permissions";

const implied = sql.join(
  Object.entries(IMPLIED_PERMISSIONS).flatMap(([granted, gives]) =>
    gives.map((permission) => sql`(${granted}::text, ${permission}::text)`),
  ),
  sql`, `,
);
const whenArchived = sql.join(
  ARCHIVED_PERMISSIONS.map((permission) => sql`${permission}`),
  sql`, `,
);

/** Whether a user is in a group. An SBU's group counts only while they belong to the SBU. */
export function inGroup(groupId: SQL, userId: SQL): SQL {
  return sql`exists (
    select 1
    from group_memberships gm
    join groups gr on gr.id = gm.group_id
    where gm.group_id = ${groupId} and gm.user_id = ${userId} and (
      gr.sbu_id is null
      or exists (
        select 1 from sbu_memberships m where m.sbu_id = gr.sbu_id and m.user_id = ${userId}
      )
    )
  )`;
}

/**
 * Every (space_id, permission) a user has. The only definition of space access: single checks and
 * list filters both use it.
 */
export function spaceAccess(userId: string | SQL): SQL {
  return sql`(
    select distinct s.id as space_id, i.gives as permission
    from spaces s
    join users u on u.id = ${userId} and u.status = 'active' and u.organization_id = s.organization_id
    cross join lateral (
      select g.permission
      from space_grants g
      where g.space_id = s.id and (
        g.everyone
        or g.user_id = u.id
        or exists (
          select 1 from sbu_memberships m where m.sbu_id = g.sbu_id and m.user_id = u.id
        )
        or ${inGroup(sql`g.group_id`, sql`u.id`)}
      )
      union all
      select 'space.administer'
      where s.owner_user_id = u.id or exists (
        select 1 from sbu_memberships m
        where m.sbu_id = s.sbu_id and m.user_id = u.id and m.role = 'admin'
      )
    ) granted
    join (values ${implied}) as i (granted, gives) on i.granted = granted.permission
    where s.status = 'active' or (s.status = 'archived' and i.gives in (${whenArchived}))
  )`;
}

/** A filter for queries on spaces. */
export function spaceFilter(userId: string, permission: SpacePermission): SQL {
  return sql`${spaces.id} in (select a.space_id from ${spaceAccess(userId)} a where a.permission = ${permission})`;
}

export async function getSpacePermissions(
  tx: Transaction,
  userId: string,
  spaceId: string,
): Promise<Set<SpacePermission>> {
  const rows = await tx.execute<{ permission: SpacePermission }>(
    sql`select a.permission from ${spaceAccess(userId)} a where a.space_id = ${spaceId}`,
  );
  return new Set(rows.map((row) => row.permission));
}

export type AuthorizedSpace = {
  user: AuthorizedUser;
  space: typeof spaces.$inferSelect;
  permissions: Set<SpacePermission>;
};

/**
 * A missing space and one the user can't view are both not found. Changes lock the space first, so
 * changes to one space take turns.
 */
export async function requireSpacePermission(
  tx: Transaction,
  actor: Actor | null,
  spaceId: string,
  permission: SpacePermission,
  options: { lock?: boolean } = {},
): Promise<AuthorizedSpace> {
  const query = tx.select().from(spaces).where(eq(spaces.id, spaceId)).$dynamic();
  const [space] = options.lock ? await query.for("no key update") : await query;
  const user = await requireUser(tx, actor);
  if (!space || space.organizationId !== user.organizationId) throw new AppError("not_found");

  const permissions = await getSpacePermissions(tx, user.id, space.id);
  if (!permissions.has("space.view")) throw new AppError("not_found");
  if (!permissions.has(permission)) throw new AppError("forbidden");
  return { user, space, permissions };
}
