import { and, eq, sql } from "drizzle-orm";
import * as Y from "yjs";

import type { Database } from "@/db";
import { discardedDrafts, pageDrafts, pages } from "@/db/schema";
import { withTransaction, type Transaction } from "@/infrastructure/transactions/with-transaction";
import { readContent, SCHEMA_VERSION } from "@/modules/pages/content";

import { fillDocument, readDocument, readTitle, writeTitle } from "./live-document";

export type DraftKey = { pageId: string; generation: number };

async function lockPage(tx: Transaction, pageId: string): Promise<boolean> {
  const [page] = await tx
    .select({ id: pages.id })
    .from(pages)
    .where(eq(pages.id, pageId))
    .for("no key update");
  return Boolean(page);
}

/**
 * Loads a draft into an empty document. A draft never opened live is converted under a lock, so it
 * happens once. Undefined when the generation has ended. Only the collaboration process calls this.
 */
export async function loadLiveDraft(
  database: Database,
  key: DraftKey,
  document: Y.Doc,
): Promise<{ stateVersion: number; title: string } | undefined> {
  const loaded = await withTransaction(database, async (tx) => {
    if (!(await lockPage(tx, key.pageId))) return undefined;
    const [draft] = await tx
      .select()
      .from(pageDrafts)
      .where(and(eq(pageDrafts.pageId, key.pageId), eq(pageDrafts.generation, key.generation)));
    if (!draft) return undefined;
    const { state, stateVersion, title } = draft;
    if (state) return { state, stateVersion, title };

    // The transaction may run again, so the real document is filled after it.
    const made = new Y.Doc();
    fillDocument(made, title, readContent(draft.content, draft.schemaVersion));
    const converted = Y.encodeStateAsUpdate(made);
    made.destroy();
    await tx
      .update(pageDrafts)
      .set({ state: converted, stateVersion: stateVersion + 1 })
      .where(eq(pageDrafts.id, draft.id));
    return { state: converted, stateVersion: stateVersion + 1, title };
  });
  if (!loaded) return undefined;

  Y.applyUpdate(document, loaded.state);
  // Restoring from the trash can change the title.
  if (readTitle(document) !== loaded.title) writeTitle(document, loaded.title);
  return { stateVersion: loaded.stateVersion, title: loaded.title };
}

/**
 * Stores a document. If its generation has ended, accepted edits join the copy kept when it was
 * replaced. Permission was checked when each edit was accepted.
 */
export async function storeLiveDraft(
  database: Database,
  key: DraftKey,
  document: Y.Doc,
  last: { stateVersion: number; title: string },
  editorUserIds: string[],
): Promise<{ stateVersion: number; title: string; valid: boolean; size: number }> {
  return withTransaction(database, async (tx) => {
    const nothing = { ...last, valid: true, size: 0 };
    // Purged. Nothing is left to keep it for.
    if (!(await lockPage(tx, key.pageId))) return nothing;

    const [draft] = await tx
      .select()
      .from(pageDrafts)
      .where(and(eq(pageDrafts.pageId, key.pageId), eq(pageDrafts.generation, key.generation)));
    const [kept] = draft
      ? []
      : await tx
          .select()
          .from(discardedDrafts)
          .where(
            and(
              eq(discardedDrafts.pageId, key.pageId),
              eq(discardedDrafts.generation, key.generation),
            ),
          );
    const row = draft ?? kept;
    if (!row) return nothing;

    // Something else stored since. Merging loses nothing.
    if (row.state && row.stateVersion !== last.stateVersion) Y.applyUpdate(document, row.state);

    const state = Y.encodeStateAsUpdate(document);
    const content = readDocument(document);
    const title = readTitle(document);
    const stateVersion = row.stateVersion + 1;
    const values = {
      state,
      stateVersion,
      content: content ?? null,
      schemaVersion: SCHEMA_VERSION,
      // A title changed here wins. One changed elsewhere, by restoring, stays.
      ...(title !== last.title && { title }),
      editorUserIds: [...new Set([...row.editorUserIds, ...editorUserIds])],
    };
    if (draft) {
      await tx
        .update(pageDrafts)
        .set({ ...values, version: sql`${pageDrafts.version} + 1` })
        .where(eq(pageDrafts.id, row.id));
    } else {
      await tx.update(discardedDrafts).set(values).where(eq(discardedDrafts.id, row.id));
    }
    return { stateVersion, title, valid: Boolean(content), size: state.length };
  });
}
