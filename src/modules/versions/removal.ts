import { and, asc, eq, inArray, notInArray, sql, type SQL } from "drizzle-orm";
import { z } from "zod";

import type { Database } from "@/db";
import {
  discardedDrafts,
  files,
  fileVersions,
  pageDrafts,
  pageVersions,
  removedPageVersions,
} from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import { withTransaction, type Transaction } from "@/infrastructure/transactions/with-transaction";
import { filesInState } from "@/modules/collaboration/live-document";
import { recheckMarks } from "@/modules/comments/page-changes";
import { fileKey } from "@/modules/files/file-views";
import { removeFileVersions } from "@/modules/files/page-files";
import { auditPage } from "@/modules/pages/page-audit";
import { pagePath } from "@/modules/pages/page-path";
import type { Actor } from "@/modules/permissions/authorize";
import { requirePagePermission, type AuthorizedPage } from "@/modules/permissions/page-access";
import { getSpacePermissions } from "@/modules/permissions/space-access";
import { refreshPageEntry } from "@/modules/search/entries";

import type { RemovalReason } from "./removal-reasons";

export const MAX_REMOVED = 50;
const numbersInput = z.array(z.int().positive()).min(1).max(MAX_REMOVED);

/** Kept drafts nobody edited can't be recovered, so they go with a removal. */
const recoverable = sql`cardinality(${discardedDrafts.editorUserIds}) > 0`;

/** Space admins who can view the page. Seeing that it exists comes first. */
async function requireRemoval(
  tx: Transaction,
  actor: Actor | null,
  pageId: string,
  options: { lock?: "space" } = {},
): Promise<AuthorizedPage> {
  const authorized = await requirePagePermission(tx, actor, pageId, "page.view", options);
  const space = await getSpacePermissions(tx, authorized.user.id, authorized.page.spaceId);
  if (!space.has("space.administer")) throw new AppError("forbidden");
  return authorized;
}

async function requireVersions(
  tx: Transaction,
  { page }: AuthorizedPage,
  input: number[],
) {
  const numbers = [...new Set(numbersInput.parse(input))];
  const rows = await tx
    .select({
      number: pageVersions.number,
      publishedByUserId: pageVersions.publishedByUserId,
      publishedAt: pageVersions.createdAt,
    })
    .from(pageVersions)
    .where(and(eq(pageVersions.pageId, page.id), inArray(pageVersions.number, numbers)))
    .orderBy(asc(pageVersions.number));
  if (rows.length !== numbers.length) throw new AppError("not_found");
  if (page.currentVersion !== null && numbers.includes(page.currentVersion)) {
    throw new AppError("conflict");
  }
  return rows;
}

/** The file versions that stored content names, worked out by the database. */
async function filesNamed(
  tx: Transaction,
  table: typeof pageVersions | typeof pageDrafts | typeof discardedDrafts,
  where: SQL | undefined,
): Promise<string[]> {
  const rows = await tx.execute<{ file_id: string; number: string }>(sql`
    select distinct m->>'fileId' as file_id, m->>'number' as number
    from ${table}, jsonb_path_query(${table.content}, 'strict $.** ? (@.type == "media").attrs') m
    where ${where}
  `);
  return rows.map((row) => fileKey({ fileId: row.file_id, number: Number(row.number) }));
}

/**
 * File versions that only these page versions use, so they can be removed with them. Those used by a
 * version that remains, the draft or a kept discarded draft are never offered.
 */
async function removableFiles(
  tx: Transaction,
  pageId: string,
  numbers: number[],
  deleteDiscarded: boolean,
) {
  const ofPage = eq(pageVersions.pageId, pageId);
  const wanted = new Set(
    await filesNamed(tx, pageVersions, and(ofPage, inArray(pageVersions.number, numbers))),
  );
  if (wanted.size === 0) return [];
  const used = [
    ...(await filesNamed(tx, pageVersions, and(ofPage, notInArray(pageVersions.number, numbers)))),
    ...(await filesNamed(tx, pageDrafts, eq(pageDrafts.pageId, pageId))),
  ];
  const states = await tx
    .select({ state: pageDrafts.state })
    .from(pageDrafts)
    .where(and(eq(pageDrafts.pageId, pageId), sql`${pageDrafts.content} is null`));
  if (!deleteDiscarded) {
    const kept = and(eq(discardedDrafts.pageId, pageId), recoverable);
    used.push(...(await filesNamed(tx, discardedDrafts, kept)));
    states.push(
      ...(await tx
        .select({ state: discardedDrafts.state })
        .from(discardedDrafts)
        .where(and(kept, sql`${discardedDrafts.content} is null`))),
    );
  }
  for (const { state } of states) if (state) used.push(...filesInState(state).map(fileKey));
  for (const key of used) wanted.delete(key);
  if (wanted.size === 0) return [];

  const rows = await tx
    .select({
      id: fileVersions.id,
      fileId: files.id,
      number: fileVersions.number,
      name: files.name,
      addedIn: fileVersions.addedIn,
    })
    .from(fileVersions)
    .innerJoin(files, eq(files.id, fileVersions.fileId))
    .where(eq(files.pageId, pageId))
    .orderBy(asc(files.nameKey), asc(files.id), asc(fileVersions.number));
  return rows.filter((row) => wanted.has(fileKey(row)));
}

/** What removing would take. */
export async function previewRemoval(
  database: Database,
  actor: Actor | null,
  input: { pageId: string; numbers: number[]; deleteDiscarded: boolean },
) {
  return withTransaction(database, async (tx) => {
    const authorized = await requireRemoval(tx, actor, input.pageId);
    const { page } = authorized;
    const versions = await requireVersions(tx, authorized, input.numbers);
    const numbers = versions.map(({ number }) => number);
    const removable = await removableFiles(tx, page.id, numbers, input.deleteDiscarded);
    const discarded = await tx
      .select({ id: discardedDrafts.id })
      .from(discardedDrafts)
      .where(and(eq(discardedDrafts.pageId, page.id), recoverable));
    return {
      path: pagePath(page),
      title: page.title,
      numbers,
      discardedDrafts: discarded.length,
      files: removable.map(({ addedIn, ...file }) => ({
        ...file,
        // Those added in the file list may be wanted without the page's text.
        suggested: addedIn === "editor",
      })),
    };
  });
}

/**
 * Deletes old versions that hold something sensitive, with their notes, and the chosen file versions
 * that only they used. History keeps their numbers, times and publishers. Can't be undone.
 */
export async function removeVersions(
  database: Database,
  actor: Actor | null,
  input: {
    pageId: string;
    numbers: number[];
    reason: RemovalReason;
    note: string | null;
    deleteDiscarded: boolean;
    fileVersionIds: string[];
  },
): Promise<void> {
  await withTransaction(database, async (tx) => {
    const authorized = await requireRemoval(tx, actor, input.pageId, { lock: "space" });
    const { user, page } = authorized;
    const versions = await requireVersions(tx, authorized, input.numbers);
    const numbers = versions.map(({ number }) => number);
    const removable = await removableFiles(tx, page.id, numbers, input.deleteDiscarded);
    const chosen = removable.filter(({ id }) => input.fileVersionIds.includes(id));
    // Something uses one of them now.
    if (chosen.length !== new Set(input.fileVersionIds).size) throw new AppError("conflict");

    await tx.insert(removedPageVersions).values(
      versions.map((version) => ({
        organizationId: page.organizationId,
        pageId: page.id,
        ...version,
        removedByUserId: user.id,
        reason: input.reason,
        note: input.note,
      })),
    );
    await tx
      .delete(pageVersions)
      .where(and(eq(pageVersions.pageId, page.id), inArray(pageVersions.number, numbers)));
    await recheckMarks(tx, page.id, numbers);
    // Its people go with it (5.5).
    await refreshPageEntry(tx, page.id);
    await tx
      .delete(discardedDrafts)
      .where(
        and(
          eq(discardedDrafts.pageId, page.id),
          input.deleteDiscarded ? undefined : sql`not (${recoverable})`,
        ),
      );
    await auditPage(tx, actor!, page, "pages.versions-removed", {
      numbers,
      reason: input.reason,
      discardedDraftsDeleted: input.deleteDiscarded,
    });
    await removeFileVersions(tx, actor!, page, chosen);
  });
}
