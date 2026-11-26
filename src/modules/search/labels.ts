import { and, asc, count, desc, eq, inArray, sql } from "drizzle-orm";

import type { Database } from "@/db";
import { labels, pageLabels, pages, spaces, users } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import { withTransaction, type Transaction } from "@/infrastructure/transactions/with-transaction";
import { pagePath } from "@/modules/pages/page-path";
import { requireUser, type Actor } from "@/modules/permissions/authorize";
import { pageFilter, requirePagePermission } from "@/modules/permissions/page-access";

import { refreshPageEntry } from "./entries";
import { labelInput, MAX_LABELS_PER_PAGE } from "./search-rules";

const SUGGESTED = 10;
const LISTED = 50;

/** More than a page may have (D13). */
export class LabelLimitError extends AppError {
  constructor() {
    super("validation_failed");
  }
}

async function labelsOf(tx: Transaction, pageId: string): Promise<string[]> {
  const rows = await tx
    .select({ name: labels.name })
    .from(pageLabels)
    .innerJoin(labels, eq(labels.id, pageLabels.labelId))
    .where(eq(pageLabels.pageId, pageId))
    .orderBy(asc(labels.name));
  return rows.map(({ name }) => name);
}

/** Shown to anyone who can view the page (D14). */
export async function getPageLabels(
  database: Database,
  actor: Actor | null,
  pageId: string,
): Promise<{ labels: string[]; mayChange: boolean }> {
  return withTransaction(database, async (tx) => {
    const { page, permissions } = await requirePagePermission(tx, actor, pageId, "page.view");
    return { labels: await labelsOf(tx, page.id), mayChange: permissions.has("page.edit") };
  });
}

async function labelIds(tx: Transaction, organizationId: string, names: string[]): Promise<string[]> {
  await tx
    .insert(labels)
    .values(names.map((name) => ({ organizationId, name })))
    .onConflictDoNothing();
  const rows = await tx
    .select({ id: labels.id })
    .from(labels)
    .where(and(eq(labels.organizationId, organizationId), inArray(labels.name, names)));
  return rows.map(({ id }) => id);
}

/** For anyone who can edit the page. Not audited and no version (D14). */
export async function addLabels(
  database: Database,
  actor: Actor | null,
  input: { pageId: string; names: string[] },
): Promise<string[]> {
  return withTransaction(database, async (tx) => {
    const { user, page } = await requirePagePermission(tx, actor, input.pageId, "page.edit", {
      lock: "page",
    });
    const names = [...new Set(input.names.map((name) => labelInput.parse(name)))];
    if (names.length === 0) throw new AppError("validation_failed");
    const existing = await labelsOf(tx, page.id);
    if (new Set([...existing, ...names]).size > MAX_LABELS_PER_PAGE) throw new LabelLimitError();
    const ids = await labelIds(tx, page.organizationId, names);
    await tx
      .insert(pageLabels)
      .values(ids.map((labelId) => ({ organizationId: page.organizationId, pageId: page.id, labelId, addedByUserId: user.id })))
      .onConflictDoNothing();
    await refreshPageEntry(tx, page.id);
    return labelsOf(tx, page.id);
  });
}

export async function removeLabel(
  database: Database,
  actor: Actor | null,
  input: { pageId: string; name: string },
): Promise<string[]> {
  return withTransaction(database, async (tx) => {
    const { page } = await requirePagePermission(tx, actor, input.pageId, "page.edit", {
      lock: "page",
    });
    const name = labelInput.parse(input.name);
    await tx
      .delete(pageLabels)
      .where(
        and(
          eq(pageLabels.pageId, page.id),
          sql`${pageLabels.labelId} in (select ${labels.id} from ${labels} where ${labels.organizationId} = ${page.organizationId} and ${labels.name} = ${name})`,
        ),
      );
    await refreshPageEntry(tx, page.id);
    return labelsOf(tx, page.id);
  });
}

/**
 * Labels starting with what is typed, on pages the person can view, most used first (D15). A label
 * used only on hidden pages is never suggested.
 */
export async function suggestLabels(
  database: Database,
  actor: Actor | null,
  query: string,
): Promise<string[]> {
  return withTransaction(database, async (tx) => {
    const user = await requireUser(tx, actor);
    const start = query.normalize("NFKC").trim().toLowerCase().slice(0, 50);
    const pattern = `${start.replace(/[\\%_]/g, "\\$&")}%`;
    const rows = await tx
      .select({ name: labels.name, uses: count() })
      .from(pageLabels)
      .innerJoin(labels, eq(labels.id, pageLabels.labelId))
      .innerJoin(pages, eq(pages.id, pageLabels.pageId))
      .where(
        and(
          eq(labels.organizationId, user.organizationId),
          sql`${labels.name} like ${pattern}`,
          pageFilter(user.id, "page.view"),
        ),
      )
      .groupBy(labels.name)
      .orderBy(desc(count()), asc(labels.name))
      .limit(SUGGESTED);
    return rows.map(({ name }) => name);
  });
}

/** Pages with the label that the person can view, newest first (D16). */
export async function listLabelPages(
  database: Database,
  actor: Actor | null,
  input: { name: string; sbuId?: string; spaceId?: string; offset?: number },
) {
  return withTransaction(database, async (tx) => {
    const user = await requireUser(tx, actor);
    const parsed = labelInput.safeParse(input.name);
    if (!parsed.success) return { name: input.name, pages: [], hasMore: false };
    const owner = sql`(select ${users.name} from ${users} where ${users.id} = ${spaces.ownerUserId})`;
    const rows = await tx
      .select({
        id: pages.id,
        title: pages.title,
        slug: pages.slug,
        spaceId: pages.spaceId,
        spaceName: sql<string>`coalesce(${spaces.name}, ${owner} || ' (personal space)')`,
        archived: sql<boolean>`${spaces.status} = 'archived'`,
        updatedAt: pages.updatedAt,
      })
      .from(pageLabels)
      .innerJoin(labels, eq(labels.id, pageLabels.labelId))
      .innerJoin(pages, eq(pages.id, pageLabels.pageId))
      .innerJoin(spaces, eq(spaces.id, pages.spaceId))
      .where(
        and(
          eq(labels.organizationId, user.organizationId),
          eq(labels.name, parsed.data),
          input.sbuId ? eq(spaces.sbuId, input.sbuId) : undefined,
          input.spaceId ? eq(pages.spaceId, input.spaceId) : undefined,
          pageFilter(user.id, "page.view"),
        ),
      )
      .orderBy(desc(pages.updatedAt), asc(pages.id))
      .offset(input.offset ?? 0)
      .limit(LISTED + 1);
    return {
      name: parsed.data,
      pages: rows.slice(0, LISTED).map((row) => ({ ...row, path: pagePath(row) })),
      hasMore: rows.length > LISTED,
    };
  });
}

/** A copy keeps the original's labels (D20). Part of the copy command. */
export async function copyLabels(
  tx: Transaction,
  from: string,
  to: { id: string; organizationId: string },
  userId: string,
): Promise<void> {
  await tx.execute(sql`
    insert into page_labels (organization_id, page_id, label_id, added_by_user_id)
    select ${to.organizationId}, ${to.id}, label_id, ${userId} from page_labels where page_id = ${from}
    on conflict do nothing
  `);
}
