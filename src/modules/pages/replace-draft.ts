import { eq, inArray, sql } from "drizzle-orm";

import { discardedDrafts, pageDrafts, users } from "@/db/schema";
import type { Transaction } from "@/infrastructure/transactions/with-transaction";
import type { Actor } from "@/modules/permissions/authorize";

import type { PageContent } from "./content";

// Parts of commands. Each is given a transaction in which the page was authorized, and locked if it
// changes anything.

export type DraftRow = typeof pageDrafts.$inferSelect;

export async function loadDraft(tx: Transaction, pageId: string): Promise<DraftRow> {
  const [draft] = await tx.select().from(pageDrafts).where(eq(pageDrafts.pageId, pageId));
  return draft;
}

export async function namesOf(tx: Transaction, userIds: string[]) {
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
export async function replaceDraft(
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
