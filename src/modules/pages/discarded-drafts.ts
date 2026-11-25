import { and, desc, eq, inArray, sql } from "drizzle-orm";

import type { Database } from "@/db";
import { discardedDrafts, pageDrafts, pageVersions, users } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import { withTransaction, type Transaction } from "@/infrastructure/transactions/with-transaction";
import { requireUser, type Actor } from "@/modules/permissions/authorize";
import { requirePagePermission } from "@/modules/permissions/page-access";

import { readContent, type PageContent } from "./content";
import { auditPage } from "./page-audit";
import { findPageId, pagePath, resolveReferences } from "./pages";

export const KEEP_DISCARDED_DAYS = 30;

type DraftRow = typeof pageDrafts.$inferSelect;

async function loadDraft(tx: Transaction, pageId: string): Promise<DraftRow> {
  const [draft] = await tx.select().from(pageDrafts).where(eq(pageDrafts.pageId, pageId));
  return draft;
}

async function namesOf(tx: Transaction, userIds: string[]) {
  if (userIds.length === 0) return [];
  return tx
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(inArray(users.id, userIds))
    .orderBy(users.name, users.id);
}

/**
 * Starts a new generation with the given content, and keeps the old draft. Connections to the old
 * one close, and edits accepted but not yet stored join the kept copy.
 */
async function replaceDraft(
  tx: Transaction,
  actor: Actor,
  draft: DraftRow,
  next: { title: string; content: PageContent; schemaVersion: number; editorUserIds: string[] },
): Promise<void> {
  await tx.insert(discardedDrafts).values({
    organizationId: draft.organizationId,
    pageId: draft.pageId,
    generation: draft.generation,
    title: draft.title,
    content: draft.content,
    state: draft.state,
    stateVersion: draft.stateVersion,
    schemaVersion: draft.schemaVersion,
    editorUserIds: draft.editorUserIds,
    discardedByUserId: actor.userId,
  });
  await tx
    .update(pageDrafts)
    .set({
      ...next,
      state: null,
      generation: draft.generation + 1,
      version: sql`${pageDrafts.version} + 1`,
    })
    .where(eq(pageDrafts.id, draft.id));
}

/** Whose edits discarding would lose. */
export async function previewDiscard(
  database: Database,
  actor: Actor | null,
  pageId: string,
): Promise<{ id: string; name: string }[]> {
  return withTransaction(database, async (tx) => {
    await requirePagePermission(tx, actor, pageId, "page.edit");
    return namesOf(tx, (await loadDraft(tx, pageId)).editorUserIds);
  });
}

/**
 * Returns the draft to the published version. A conflict if someone not in the confirmed list has
 * edited, if nothing would be lost, or if the page was never published.
 */
export async function discardDraft(
  database: Database,
  actor: Actor | null,
  input: { pageId: string; confirmedUserIds: string[] },
): Promise<void> {
  await withTransaction(database, async (tx) => {
    const { page } = await requirePagePermission(tx, actor, input.pageId, "page.edit", {
      lock: "page",
    });
    const draft = await loadDraft(tx, page.id);
    if (
      page.currentVersion === null ||
      draft.editorUserIds.length === 0 ||
      draft.editorUserIds.some((id) => !input.confirmedUserIds.includes(id))
    ) {
      throw new AppError("conflict");
    }
    const [version] = await tx
      .select()
      .from(pageVersions)
      .where(and(eq(pageVersions.pageId, page.id), eq(pageVersions.number, page.currentVersion)));
    await replaceDraft(tx, actor!, draft, {
      title: version.title,
      content: readContent(version.content, version.schemaVersion),
      schemaVersion: version.schemaVersion,
      editorUserIds: [],
    });
    await auditPage(tx, actor!, page, "pages.draft-discarded", { generation: draft.generation });
  });
}

const age = sql`make_interval(days => ${KEEP_DISCARDED_DAYS})`;
const recoverable = sql`${discardedDrafts.discardedAt} > clock_timestamp() - ${age} and cardinality(${discardedDrafts.editorUserIds}) > 0`;

async function loadDiscarded(tx: Transaction, pageId: string, id: string) {
  const [row] = await tx
    .select()
    .from(discardedDrafts)
    .where(and(eq(discardedDrafts.id, id), eq(discardedDrafts.pageId, pageId), recoverable));
  if (!row) throw new AppError("not_found");
  return row;
}

/** A page's discarded drafts, and one of them in full if asked. For people who can edit it. */
export async function listDiscardedDrafts(
  database: Database,
  actor: Actor | null,
  input: { spaceId: string; slug: string; showId?: string },
) {
  return withTransaction(database, async (tx) => {
    await requireUser(tx, actor);
    const pageId = await findPageId(tx, input.spaceId, input.slug);
    if (!pageId) throw new AppError("not_found");
    const { user, page, permissions } = await requirePagePermission(tx, actor, pageId, "page.edit");
    const rows = await tx
      .select({
        id: discardedDrafts.id,
        title: discardedDrafts.title,
        editorUserIds: discardedDrafts.editorUserIds,
        discardedAt: discardedDrafts.discardedAt,
        discardedBy: users.name,
      })
      .from(discardedDrafts)
      .innerJoin(users, eq(users.id, discardedDrafts.discardedByUserId))
      .where(and(eq(discardedDrafts.pageId, page.id), recoverable))
      .orderBy(desc(discardedDrafts.generation));
    const people = await namesOf(tx, [...new Set(rows.flatMap((row) => row.editorUserIds))]);
    const names = new Map(people.map(({ id, name }) => [id, name]));

    let shown;
    if (input.showId) {
      const row = await loadDiscarded(tx, page.id, input.showId);
      const content = row.content === null ? undefined : readContent(row.content, row.schemaVersion);
      shown = {
        id: row.id,
        title: row.title,
        content,
        ...(await resolveReferences(tx, user, { id: page.id, permissions }, content)),
      };
    }
    return {
      pageId: page.id,
      path: pagePath(page),
      drafts: rows.map(({ editorUserIds, ...row }) => ({
        ...row,
        editors: editorUserIds.map((id) => names.get(id) ?? ""),
      })),
      shown,
    };
  });
}

/** Makes a discarded draft the draft again. The draft it replaces is kept the same way. */
export async function recoverDraft(
  database: Database,
  actor: Actor | null,
  input: { pageId: string; discardedId: string },
): Promise<void> {
  await withTransaction(database, async (tx) => {
    const { user, page } = await requirePagePermission(tx, actor, input.pageId, "page.edit", {
      lock: "page",
    });
    const kept = await loadDiscarded(tx, page.id, input.discardedId);
    if (kept.content === null) throw new AppError("validation_failed");
    await replaceDraft(tx, actor!, await loadDraft(tx, page.id), {
      title: kept.title,
      content: readContent(kept.content, kept.schemaVersion),
      schemaVersion: kept.schemaVersion,
      editorUserIds: [...new Set([...kept.editorUserIds, user.id])],
    });
    await auditPage(tx, actor!, page, "pages.draft-recovered", { generation: kept.generation });
  });
}

/** For the hourly cleanup. */
export async function deleteOldDiscardedDrafts(database: Database): Promise<void> {
  await database
    .delete(discardedDrafts)
    .where(sql`${discardedDrafts.discardedAt} <= clock_timestamp() - ${age}`);
}
