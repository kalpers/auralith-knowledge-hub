import { and, asc, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";

import type { Database } from "@/db";
import { files, pages, users } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import { withTransaction, type Transaction } from "@/infrastructure/transactions/with-transaction";
import { pastTrashPeriod } from "@/modules/organization/retention";
import type { Actor } from "@/modules/permissions/authorize";
import type { FileRow } from "@/modules/permissions/file-access";
import { pageAccess, type PageRow } from "@/modules/permissions/page-access";
import { requireSpacePermission } from "@/modules/permissions/space-access";
import { refreshFileEntry } from "@/modules/search/entries";

import { auditFile } from "./file-audit";
import { fileNameKey } from "./file-rules";
import { assertRoomForFile, findByName, purgeFileRows } from "./page-files";

const PURGE_BATCH = 50;

/**
 * For space admins. Names only of files they could see. Files of a trashed page are in the trash
 * with it.
 */
export async function listFileTrash(database: Database, actor: Actor | null, spaceId: string) {
  return withTransaction(database, async (tx) => {
    const { user } = await requireSpacePermission(tx, actor, spaceId, "space.administer");
    const seen = sql<boolean>`exists (
      select 1 from ${pageAccess(user.id, spaceId)} a
      where a.page_id = ${pages.id} and (
        a.permission = 'page.edit'
        or (a.permission = 'page.view' and exists (
          select 1 from file_versions v where v.file_id = ${files.id} and v.visible_to_readers
        ))
      )
    )`;
    const rows = await tx
      .select({
        id: files.id,
        name: files.name,
        pageTitle: pages.title,
        seen,
        trashedAt: files.trashedAt,
        trashedBy: users.name,
      })
      .from(files)
      .innerJoin(pages, eq(pages.id, files.pageId))
      .innerJoin(users, eq(users.id, files.trashedByUserId))
      .where(and(eq(pages.spaceId, spaceId), isNull(pages.trashedAt), isNotNull(files.trashedAt)))
      .orderBy(desc(files.trashedAt), asc(files.id));
    return rows.map(({ seen: mayName, name, pageTitle, ...row }) => ({
      ...row,
      name: mayName ? name : null,
      pageTitle: mayName ? pageTitle : null,
    }));
  });
}

async function requireTrashedFile(
  tx: Transaction,
  actor: Actor | null,
  input: { spaceId: string; fileId: string },
): Promise<{ file: FileRow; page: PageRow }> {
  await requireSpacePermission(tx, actor, input.spaceId, "space.administer", { lock: true });
  const [found] = await tx
    .select({ pageId: files.pageId })
    .from(files)
    .where(eq(files.id, input.fileId));
  if (!found) throw new AppError("not_found");
  const [page] = await tx
    .select()
    .from(pages)
    .where(
      and(eq(pages.id, found.pageId), eq(pages.spaceId, input.spaceId), isNull(pages.trashedAt)),
    )
    .for("no key update");
  if (!page) throw new AppError("not_found");
  const [file] = await tx
    .select()
    .from(files)
    .where(and(eq(files.id, input.fileId), isNotNull(files.trashedAt)));
  if (!file) throw new AppError("not_found");
  return { file, page };
}

/** Returns a file to its page. A name clash is a conflict. */
export async function restoreFile(
  database: Database,
  actor: Actor | null,
  input: { spaceId: string; fileId: string; newName?: string },
): Promise<void> {
  await withTransaction(database, async (tx) => {
    const { file, page } = await requireTrashedFile(tx, actor, input);
    const name = input.newName ?? file.name;
    if (await findByName(tx, page.id, name)) throw new AppError("conflict");
    await assertRoomForFile(tx, page.id);
    await tx
      .update(files)
      .set({
        name,
        nameKey: fileNameKey(name),
        trashedAt: null,
        trashedByUserId: null,
        version: sql`${files.version} + 1`,
      })
      .where(eq(files.id, file.id));
    // It may have a new name.
    await refreshFileEntry(tx, file.id);
    await auditFile(tx, actor!, { type: "file", id: file.id }, page, "files.restored", {
      pageId: page.id,
    });
  });
}

export async function purgeFile(
  database: Database,
  actor: Actor | null,
  input: { spaceId: string; fileId: string },
): Promise<void> {
  await withTransaction(database, async (tx) => {
    const { file, page } = await requireTrashedFile(tx, actor, input);
    await purgeFileRows(tx, actor!, page, [file.id]);
  });
}

/** For the hourly cleanup. Each file is its own transaction. */
export async function purgeOldFiles(database: Database): Promise<number> {
  const old = and(
    isNotNull(files.trashedAt),
    pastTrashPeriod(files.trashedAt, files.organizationId),
  );
  const due = await database
    .select({ id: files.id, pageId: files.pageId })
    .from(files)
    .where(old)
    .orderBy(asc(files.trashedAt))
    .limit(PURGE_BATCH);
  let purged = 0;
  for (const { id, pageId } of due) {
    purged += await withTransaction(database, async (tx) => {
      const [page] = await tx.select().from(pages).where(eq(pages.id, pageId)).for("no key update");
      // It may have been restored meanwhile.
      const [file] = await tx
        .select({ id: files.id })
        .from(files)
        .where(and(eq(files.id, id), old));
      if (!page || !file) return 0;
      await purgeFileRows(tx, "system", page, [id]);
      return 1;
    });
  }
  return purged;
}
