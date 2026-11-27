import { and, asc, eq, inArray, sql } from "drizzle-orm";

import type { Database } from "@/db";
import { users } from "@/db/schema";
import { withTransaction, type Transaction } from "@/infrastructure/transactions/with-transaction";
import type { Actor } from "@/modules/permissions/authorize";
import { getPagePermissions, requirePagePermission } from "@/modules/permissions/page-access";

const FOUND = 10;
/** Each is checked with the page engine, so only so many are. */
const CHECKED = 50;

export type Person = { id: string; name: string };

/**
 * Active people who can view a page, for someone editing it, or commenting on it. For choosing its
 * owner, people who can edit it (Phase 13 C1). No email addresses.
 */
export async function findPeopleForPage(
  database: Database,
  actor: Actor | null,
  input: { pageId: string; query: string; for?: "editing" | "commenting" | "owning" },
): Promise<Person[]> {
  return withTransaction(database, async (tx) => {
    const permission = input.for === "commenting" ? "page.comment" : "page.edit";
    const { user, page } = await requirePagePermission(tx, actor, input.pageId, permission);
    const text = input.query.trim().toLowerCase();
    if (text === "") return [];
    const pattern = `%${text.replace(/[\\%_]/g, "\\$&")}%`;
    const candidates = await tx
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(
        and(
          eq(users.organizationId, user.organizationId),
          eq(users.status, "active"),
          sql`lower(${users.name}) like ${pattern}`,
        ),
      )
      .orderBy(asc(sql`lower(${users.name})`), asc(users.id))
      .limit(CHECKED);

    const found: Person[] = [];
    for (const person of candidates) {
      if (found.length === FOUND) break;
      const permissions = await getPagePermissions(tx, person.id, page.id);
      if (permissions.has(input.for === "owning" ? "page.edit" : "page.view")) found.push(person);
    }
    return found;
  });
}

/** Current names. Anonymized people have the name they were given then. */
export async function resolvePeople(
  tx: Transaction,
  organizationId: string,
  ids: string[],
): Promise<Record<string, string>> {
  if (ids.length === 0) return {};
  const rows = await tx
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(and(eq(users.organizationId, organizationId), inArray(users.id, ids)));
  return Object.fromEntries(rows.map(({ id, name }) => [id, name]));
}

/** The names behind mentions and tasks, for someone editing the page. */
export async function getPeopleNames(
  database: Database,
  actor: Actor | null,
  input: { pageId: string; userIds: string[] },
): Promise<Record<string, string>> {
  return withTransaction(database, async (tx) => {
    const { user } = await requirePagePermission(tx, actor, input.pageId, "page.edit");
    return resolvePeople(tx, user.organizationId, input.userIds);
  });
}
