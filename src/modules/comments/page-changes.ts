import { and, desc, eq, inArray, or } from "drizzle-orm";

import { comments, commentThreads, pageVersions, reactions } from "@/db/schema";
import type { Transaction } from "@/infrastructure/transactions/with-transaction";
import { readContent, type PageContent } from "@/modules/pages/content";
import { deleteCommentEntries } from "@/modules/search/entries";

import { markedThreads, quoteAt } from "./anchors";

// Parts of page commands, given a transaction in which the page is authorized and locked.

/**
 * After a version is published or restored: each thread it marks records the version and the text
 * under its mark. Readers see only that text (C2). Marks naming other pages' threads are ignored.
 */
export async function recordMarks(
  tx: Transaction,
  pageId: string,
  number: number,
  content: PageContent,
): Promise<void> {
  for (const [threadId, quote] of markedThreads(content)) {
    await tx
      .update(commentThreads)
      .set({ markedVersion: number, publishedQuote: quote })
      .where(
        and(
          eq(commentThreads.id, threadId),
          eq(commentThreads.pageId, pageId),
          eq(commentThreads.kind, "inline"),
        ),
      );
  }
}

/**
 * After versions are removed (C5): threads take their text again from the newest remaining version
 * holding their mark, or else the version they were started on. With neither, the text is cleared,
 * and a thread started on the draft goes back to editors only.
 */
export async function recheckMarks(
  tx: Transaction,
  pageId: string,
  removed: number[],
): Promise<void> {
  const affected = await tx
    .select()
    .from(commentThreads)
    .where(
      and(
        eq(commentThreads.pageId, pageId),
        or(
          inArray(commentThreads.markedVersion, removed),
          inArray(commentThreads.anchorVersion, removed),
        ),
      ),
    );
  if (affected.length === 0) return;
  const remaining = await tx
    .select({
      number: pageVersions.number,
      content: pageVersions.content,
      schemaVersion: pageVersions.schemaVersion,
    })
    .from(pageVersions)
    .where(eq(pageVersions.pageId, pageId))
    .orderBy(desc(pageVersions.number));
  const versions = remaining.map((row) => ({
    number: row.number,
    content: readContent(row.content, row.schemaVersion),
  }));
  const marks = versions.map((version) => ({ ...version, marked: markedThreads(version.content) }));

  for (const thread of affected) {
    const holder = marks.find((version) => version.marked.has(thread.id));
    const anchored = versions.find((version) => version.number === thread.anchorVersion);
    const quote = holder
      ? holder.marked.get(thread.id)!
      : anchored
        ? quoteAt(anchored.content, {
            block: thread.anchorBlock!,
            from: thread.anchorFrom!,
            to: thread.anchorTo!,
          })
        : null;
    await tx
      .update(commentThreads)
      .set({ markedVersion: holder?.number ?? null, publishedQuote: quote })
      .where(eq(commentThreads.id, thread.id));
  }
}

/** Before a page is purged. Its notices are deleted by the caller first. */
export async function deleteComments(tx: Transaction, pageId: string): Promise<void> {
  await deleteCommentEntries(tx, pageId);
  await tx.delete(reactions).where(eq(reactions.pageId, pageId));
  await tx.delete(comments).where(eq(comments.pageId, pageId));
  await tx.delete(commentThreads).where(eq(commentThreads.pageId, pageId));
}
