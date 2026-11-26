import { and, arrayContains, asc, eq, gt, inArray, isNull, sql, type SQL } from "drizzle-orm";

import type { Database } from "@/db";
import {
  comments,
  files,
  labels,
  organizations,
  pageLabels,
  pages,
  pageVersions,
  searchEntries,
} from "@/db/schema";
import { withTransaction, type Transaction } from "@/infrastructure/transactions/with-transaction";
import { commentText, mentionedIn, readCommentBody } from "@/modules/comments/comment-content";
import { readContent } from "@/modules/pages/content";
import { resolvePeople } from "@/modules/pages/page-people";

import { MAX_INDEXED, pageText, type SearchLanguage } from "./search-rules";

// Parts of other commands, given their transaction. A row holds published text only (D4). Who may
// see it is decided when searching.

/**
 * The organization's language. Shared, so a change of language waits for writes in progress, and
 * they for it, and no row is left in the old language.
 */
export async function searchLanguage(
  tx: Transaction,
  organizationId: string,
  options: { forWriting?: boolean } = {},
): Promise<SearchLanguage> {
  const query = tx
    .select({ language: organizations.searchLanguage })
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .$dynamic();
  const [row] = options.forWriting ? await query.for("share") : await query;
  return row.language;
}

/** Title first, then labels, then text (D1). */
export function vectorOf(language: SearchLanguage | SQL, title: SQL | string, labelText: SQL | string, body: SQL | string): SQL {
  const config = sql`${language}::regconfig`;
  return sql`setweight(to_tsvector(${config}, ${title}), 'A') || setweight(to_tsvector(${config}, ${labelText}), 'B') || setweight(to_tsvector(${config}, ${body}), 'C')`;
}

type Entry = {
  organizationId: string;
  kind: "page" | "comment" | "file";
  pageId: string;
  commentId?: string;
  fileId?: string;
  title: string;
  body: string;
  labelText: string;
  namedUserIds: string[];
  authorUserIds: string[];
  changedAt: Date;
};

async function save(tx: Transaction, entry: Entry): Promise<void> {
  const language = await searchLanguage(tx, entry.organizationId, { forWriting: true });
  const vector = vectorOf(language, entry.title, entry.labelText, entry.body);
  const values = { ...entry, vector };
  await tx
    .insert(searchEntries)
    .values(values)
    .onConflictDoUpdate({
      target: [searchEntries.kind, searchEntries.pageId, searchEntries.commentId, searchEntries.fileId],
      set: {
        title: values.title,
        body: values.body,
        labelText: values.labelText,
        namedUserIds: values.namedUserIds,
        authorUserIds: values.authorUserIds,
        changedAt: values.changedAt,
        vector,
      },
    });
}

async function labelTextOf(tx: Transaction, pageId: string): Promise<string> {
  const rows = await tx
    .select({ name: labels.name })
    .from(pageLabels)
    .innerJoin(labels, eq(labels.id, pageLabels.labelId))
    .where(eq(pageLabels.pageId, pageId))
    .orderBy(asc(labels.name));
  return rows.map(({ name }) => name).join(" ");
}

/** After a publish, restore, removal, title or label change. A page never published has no row. */
export async function refreshPageEntry(tx: Transaction, pageId: string): Promise<void> {
  const [page] = await tx.select().from(pages).where(eq(pages.id, pageId));
  if (!page) return;
  if (page.currentVersion === null) {
    await tx.delete(searchEntries).where(and(eq(searchEntries.pageId, pageId), eq(searchEntries.kind, "page")));
    return;
  }
  const versions = await tx
    .select({
      number: pageVersions.number,
      content: pageVersions.content,
      schemaVersion: pageVersions.schemaVersion,
      publishedByUserId: pageVersions.publishedByUserId,
      contributorUserIds: pageVersions.contributorUserIds,
      createdAt: pageVersions.createdAt,
    })
    .from(pageVersions)
    .where(eq(pageVersions.pageId, pageId));
  const current = versions.find(({ number }) => number === page.currentVersion)!;
  const content = readContent(current.content, current.schemaVersion);
  const mentioned = pageText(content, {}).namedUserIds;
  const { text, namedUserIds } = pageText(content, await resolvePeople(tx, page.organizationId, mentioned));
  await save(tx, {
    organizationId: page.organizationId,
    kind: "page",
    pageId,
    title: page.title,
    body: text,
    labelText: await labelTextOf(tx, pageId),
    namedUserIds,
    // Every remaining version's people, so removing one forgets them (5.5).
    authorUserIds: [
      ...new Set(versions.flatMap((version) => [version.publishedByUserId, ...version.contributorUserIds])),
    ],
    changedAt: current.createdAt,
  });
}

/** After a comment is added, edited or deleted. */
export async function refreshCommentEntry(tx: Transaction, commentId: string): Promise<void> {
  const [comment] = await tx.select().from(comments).where(eq(comments.id, commentId));
  if (!comment || comment.deletedAt || comment.body === null) {
    await tx.delete(searchEntries).where(eq(searchEntries.commentId, commentId));
    return;
  }
  const body = readCommentBody(comment.body, comment.schemaVersion);
  const mentioned = mentionedIn(body);
  const names = await resolvePeople(tx, comment.organizationId, mentioned);
  const text = [commentText(body, MAX_INDEXED), ...mentioned.map((id) => names[id] ?? "")].join(" ");
  await save(tx, {
    organizationId: comment.organizationId,
    kind: "comment",
    pageId: comment.pageId,
    commentId,
    title: "",
    body: text,
    labelText: "",
    namedUserIds: mentioned,
    authorUserIds: [comment.authorUserId],
    changedAt: comment.editedAt ?? comment.createdAt,
  });
}

/** After a file is added, copied, renamed or restored. Its versions are checked when searching. */
export async function refreshFileEntry(tx: Transaction, fileId: string): Promise<void> {
  const [file] = await tx.select().from(files).where(eq(files.id, fileId));
  if (!file) {
    await tx.delete(searchEntries).where(eq(searchEntries.fileId, fileId));
    return;
  }
  await save(tx, {
    organizationId: file.organizationId,
    kind: "file",
    pageId: file.pageId,
    fileId,
    // Words in a filename are apart at dots, dashes and underscores.
    title: file.name,
    body: file.name.replace(/[._-]+/g, " "),
    labelText: "",
    namedUserIds: [],
    authorUserIds: [],
    changedAt: file.updatedAt,
  });
}

export async function deleteFileEntry(tx: Transaction, fileId: string): Promise<void> {
  await tx.delete(searchEntries).where(eq(searchEntries.fileId, fileId));
}

export async function deleteCommentEntries(tx: Transaction, pageId: string): Promise<void> {
  await tx.delete(searchEntries).where(and(eq(searchEntries.pageId, pageId), eq(searchEntries.kind, "comment")));
}

/** After a person's name changes: the rows that name them. */
export async function refreshNamed(tx: Transaction, userId: string): Promise<void> {
  const rows = await tx
    .select({ kind: searchEntries.kind, pageId: searchEntries.pageId, commentId: searchEntries.commentId })
    .from(searchEntries)
    .where(arrayContains(searchEntries.namedUserIds, [userId]));
  for (const row of rows) {
    if (row.kind === "page") await refreshPageEntry(tx, row.pageId);
    if (row.kind === "comment") await refreshCommentEntry(tx, row.commentId!);
  }
}

/** Every row in the organization's language, after it changes (D10). */
export async function rebuildVectors(
  tx: Transaction,
  organizationId: string,
  language: SearchLanguage,
): Promise<void> {
  await tx
    .update(searchEntries)
    .set({ vector: vectorOf(language, sql`${searchEntries.title}`, sql`${searchEntries.labelText}`, sql`${searchEntries.body}`) })
    .where(eq(searchEntries.organizationId, organizationId));
}

const BATCH = 200;

/**
 * Builds every row from what is stored now, as the commands would (D11). Safe to run again. Each
 * batch is its own transaction.
 */
export async function reindexAll(database: Database): Promise<{ pages: number; comments: number; files: number }> {
  const counts = { pages: 0, comments: 0, files: 0 };
  const each = async (
    load: (after: string) => Promise<{ id: string }[]>,
    refresh: (tx: Transaction, id: string) => Promise<void>,
    kind: keyof typeof counts,
  ) => {
    let after = "00000000-0000-0000-0000-000000000000";
    for (;;) {
      const batch = await load(after);
      if (batch.length === 0) return;
      await withTransaction(database, async (tx) => {
        for (const { id } of batch) await refresh(tx, id);
      });
      counts[kind] += batch.length;
      after = batch.at(-1)!.id;
    }
  };
  await each(
    (after) => database.select({ id: pages.id }).from(pages).where(gt(pages.id, after)).orderBy(asc(pages.id)).limit(BATCH),
    refreshPageEntry,
    "pages",
  );
  await each(
    (after) =>
      database
        .select({ id: comments.id })
        .from(comments)
        .where(and(gt(comments.id, after), isNull(comments.deletedAt)))
        .orderBy(asc(comments.id))
        .limit(BATCH),
    refreshCommentEntry,
    "comments",
  );
  await each(
    (after) => database.select({ id: files.id }).from(files).where(gt(files.id, after)).orderBy(asc(files.id)).limit(BATCH),
    refreshFileEntry,
    "files",
  );
  return counts;
}

/** Before a page is purged: its rows and everything else this module keeps about it. */
export async function deletePageEntries(tx: Transaction, pageIds: string[]): Promise<void> {
  if (pageIds.length === 0) return;
  await tx.delete(searchEntries).where(inArray(searchEntries.pageId, pageIds));
}
