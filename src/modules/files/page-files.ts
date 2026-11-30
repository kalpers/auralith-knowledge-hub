import { and, count, eq, inArray, isNull, notExists, sql } from "drizzle-orm";

import { files, fileVersions, organizations, storedObjects } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import { writeOutboxEvent } from "@/infrastructure/outbox/write-outbox-event";
import type { Transaction } from "@/infrastructure/transactions/with-transaction";
import type { Actor } from "@/modules/permissions/authorize";
import { readableVersions, type FileRow } from "@/modules/permissions/file-access";
import type { PagePermission } from "@/modules/permissions/page-access";
import { deleteFileEntry, refreshFileEntry } from "@/modules/search/entries";

import { auditFile } from "./file-audit";
import { fileEventDefinitions, RELEASE_DELAY_SECONDS } from "./file-events";
import { fileNameKey, MAX_FILES_PER_PAGE, numberedName } from "./file-rules";
import { fileKey, type FileReference, type FileView, type ShownFile } from "./file-views";

// Parts of commands. Each is given a transaction in which the page was authorized, and locked if it
// changes anything.

type ObjectRow = typeof storedObjects.$inferSelect;
type PageRef = { id: string; organizationId: string; spaceId: string };

export function showFile(
  file: FileRow,
  number: number,
  object: ObjectRow,
  newest: number,
): ShownFile {
  return {
    state: "ok",
    fileId: file.id,
    number,
    name: file.name,
    kind: object.kind!,
    size: object.size!,
    width: object.width,
    height: object.height,
    newest,
  };
}

/** What a page's content shows of its own files. Files of other pages are never found. */
export async function resolveFiles(
  tx: Transaction,
  pageId: string,
  permissions: Set<PagePermission>,
  references: FileReference[],
): Promise<Record<string, FileView>> {
  if (references.length === 0) return {};
  const rows = await tx
    .select({ file: files, version: fileVersions, object: storedObjects })
    .from(fileVersions)
    .innerJoin(files, eq(files.id, fileVersions.fileId))
    .innerJoin(storedObjects, eq(storedObjects.id, fileVersions.storedObjectId))
    .where(
      and(
        eq(files.pageId, pageId),
        inArray(files.id, [...new Set(references.map(({ fileId }) => fileId))]),
        readableVersions(permissions),
      ),
    );
  const newest = new Map<string, number>();
  for (const { file, version } of rows) {
    newest.set(file.id, Math.max(newest.get(file.id) ?? 0, version.number));
  }
  const wanted = new Set(references.map(fileKey));
  return Object.fromEntries(
    rows.flatMap(({ file, version, object }): [string, FileView][] => {
      const reference = { fileId: file.id, number: version.number };
      const key = fileKey(reference);
      if (!wanted.has(key)) return [];
      if (file.trashedAt) return [[key, { state: "trashed", ...reference }]];
      return [[key, showFile(file, version.number, object, newest.get(file.id)!)]];
    }),
  );
}

/**
 * Where the files that readers of a page's published version see are stored, for an export. Files
 * of other pages, trashed files and versions only editors see are never found.
 */
export async function readerFileObjects(
  tx: Transaction,
  pageId: string,
  references: FileReference[],
): Promise<{ fileId: string; number: number; name: string; kind: string; size: number; width: number | null; height: number | null; objectKey: string }[]> {
  if (references.length === 0) return [];
  const rows = await tx
    .select({
      fileId: files.id,
      number: fileVersions.number,
      name: files.name,
      kind: storedObjects.kind,
      size: storedObjects.size,
      width: storedObjects.width,
      height: storedObjects.height,
      objectKey: storedObjects.key,
    })
    .from(fileVersions)
    .innerJoin(files, eq(files.id, fileVersions.fileId))
    .innerJoin(storedObjects, eq(storedObjects.id, fileVersions.storedObjectId))
    .where(
      and(
        eq(files.pageId, pageId),
        isNull(files.trashedAt),
        inArray(files.id, [...new Set(references.map(({ fileId }) => fileId))]),
        readableVersions(new Set(["page.view"])),
      ),
    );
  const wanted = new Set(references.map(fileKey));
  return rows
    .filter((row) => wanted.has(fileKey(row)) && row.kind !== null && row.size !== null)
    .map((row) => ({ ...row, kind: row.kind!, size: row.size! }));
}

/** Publishing lets readers see what it uses. Content may use only its own page's files. */
export async function publishFiles(
  tx: Transaction,
  pageId: string,
  references: FileReference[],
): Promise<void> {
  if (references.length === 0) return;
  const ids = [...new Set(references.map(({ fileId }) => fileId))];
  const found = await tx
    .select({ id: files.id, pageId: files.pageId, newest: files.newestVersion })
    .from(files)
    .where(inArray(files.id, ids));
  if (found.some((file) => file.pageId !== pageId)) throw new AppError("validation_failed");
  // Those not found were purged. They show as deleted.
  if (found.length === 0) return;
  const own = new Map(found.map(({ id, newest }) => [id, newest]));
  const rows = await tx
    .select({
      id: fileVersions.id,
      fileId: fileVersions.fileId,
      number: fileVersions.number,
      visible: fileVersions.visibleToReaders,
    })
    .from(fileVersions)
    .where(inArray(fileVersions.fileId, [...own.keys()]));
  const byKey = new Map(rows.map((row) => [fileKey(row), row]));
  const shown = new Set<string>();
  for (const reference of references) {
    const newest = own.get(reference.fileId);
    if (newest === undefined) continue;
    const row = byKey.get(fileKey(reference));
    if (!row) {
      // Removed, so it shows as deleted too. Numbers never given are refused.
      if (reference.number <= newest) continue;
      throw new AppError("validation_failed");
    }
    if (!row.visible) shown.add(row.id);
  }
  if (shown.size === 0) return;
  await tx
    .update(fileVersions)
    .set({ visibleToReaders: true })
    .where(inArray(fileVersions.id, [...shown]));
}

export async function maxFileMegabytes(tx: Transaction, organizationId: string): Promise<number> {
  const [organization] = await tx
    .select({ megabytes: organizations.maxFileMegabytes })
    .from(organizations)
    .where(eq(organizations.id, organizationId));
  return organization.megabytes;
}

export async function assertRoomForFile(tx: Transaction, pageId: string): Promise<void> {
  const [{ total }] = await tx
    .select({ total: count() })
    .from(files)
    .where(and(eq(files.pageId, pageId), isNull(files.trashedAt)));
  if (total >= MAX_FILES_PER_PAGE) throw new AppError("too_many_files");
}

export async function findByName(
  tx: Transaction,
  pageId: string,
  name: string,
): Promise<FileRow | undefined> {
  const [file] = await tx
    .select()
    .from(files)
    .where(
      and(
        eq(files.pageId, pageId),
        eq(files.nameKey, fileNameKey(name)),
        isNull(files.trashedAt),
      ),
    );
  return file;
}

/** The name, with a number when the page already has it. */
export async function freeName(tx: Transaction, pageId: string, name: string): Promise<string> {
  for (let number = 1; number <= MAX_FILES_PER_PAGE + 1; number += 1) {
    const candidate = number === 1 ? name : numberedName(name, number);
    if (!(await findByName(tx, pageId, candidate))) return candidate;
  }
  throw new AppError("conflict");
}

/** Keeps a stored object from being removed until the transaction ends. False if it is gone. */
export async function holdObject(tx: Transaction, objectId: string): Promise<boolean> {
  const [object] = await tx
    .select({ id: storedObjects.id })
    .from(storedObjects)
    .where(eq(storedObjects.id, objectId))
    .for("key share");
  return Boolean(object);
}

/**
 * Gives a copied page its own files: those its content uses, at those versions, sharing the stored
 * bytes. Returns each reference's replacement. What can't be copied gets an ID of nothing, so the
 * copy says it was deleted.
 */
export async function copyFiles(
  tx: Transaction,
  actor: Actor,
  source: { id: string; published: boolean },
  copy: { id: string; organizationId: string },
  references: FileReference[],
): Promise<Map<string, FileReference>> {
  const replacements = new Map<string, FileReference>();
  for (const id of new Set(references.map(({ fileId }) => fileId))) {
    const wanted = new Set(
      references.filter(({ fileId }) => fileId === id).map(({ number }) => number),
    );
    const nothing = crypto.randomUUID();
    for (const number of wanted) {
      replacements.set(fileKey({ fileId: id, number }), { fileId: nothing, number });
    }
    const rows = await tx
      .select({ file: files, version: fileVersions })
      .from(fileVersions)
      .innerJoin(files, eq(files.id, fileVersions.fileId))
      .where(
        and(
          eq(files.id, id),
          eq(files.pageId, source.id),
          isNull(files.trashedAt),
          inArray(fileVersions.number, [...wanted]),
          // A page never published is copied from its draft, by someone who can edit it.
          source.published ? eq(fileVersions.visibleToReaders, true) : undefined,
        ),
      )
      .orderBy(fileVersions.number);
    const kept = [];
    for (const row of rows) if (await holdObject(tx, row.version.storedObjectId)) kept.push(row);
    if (kept.length === 0) continue;
    const [made] = await tx
      .insert(files)
      .values({
        organizationId: copy.organizationId,
        pageId: copy.id,
        name: kept[0].file.name,
        nameKey: kept[0].file.nameKey,
        newestVersion: kept.length,
      })
      .returning({ id: files.id });
    for (const [index, { version }] of kept.entries()) {
      await tx.insert(fileVersions).values({
        organizationId: copy.organizationId,
        fileId: made.id,
        number: index + 1,
        storedObjectId: version.storedObjectId,
        visibleToReaders: false,
        addedIn: "editor",
        uploadedByUserId: actor.userId,
      });
      replacements.set(fileKey({ fileId: id, number: version.number }), {
        fileId: made.id,
        number: index + 1,
      });
    }
    await refreshFileEntry(tx, made.id);
  }
  return replacements;
}

/** Lets go of stored objects nothing uses any more. Their bytes are removed after commit. */
export async function releaseObjects(tx: Transaction, objectIds: string[]): Promise<number> {
  let released = 0;
  for (const id of [...new Set(objectIds)].sort()) {
    // Waits for anyone about to use it. The next statement sees whether they did.
    const [object] = await tx
      .select()
      .from(storedObjects)
      .where(eq(storedObjects.id, id))
      .for("update");
    if (!object) continue;
    const removed = await tx
      .delete(storedObjects)
      .where(
        and(
          eq(storedObjects.id, id),
          notExists(
            tx
              .select({ id: fileVersions.id })
              .from(fileVersions)
              .where(eq(fileVersions.storedObjectId, id)),
          ),
        ),
      )
      .returning({ id: storedObjects.id });
    if (removed.length === 0) continue;
    released += 1;
    await writeOutboxEvent(tx, fileEventDefinitions, {
      organizationId: object.organizationId,
      event: "files.object-released",
      payload: { key: object.key },
      delaySeconds: RELEASE_DELAY_SECONDS,
    });
  }
  return released;
}

async function deleteFileRow(tx: Transaction, fileId: string): Promise<string[]> {
  await deleteFileEntry(tx, fileId);
  // Lets the append-only trigger accept deletions for this file, in this transaction only.
  await tx.execute(sql`select set_config('scribehall.purging_file', ${fileId}, true)`);
  const removed = await tx
    .delete(fileVersions)
    .where(eq(fileVersions.fileId, fileId))
    .returning({ objectId: fileVersions.storedObjectId });
  await tx.execute(sql`select set_config('scribehall.purging_file', '', true)`);
  await tx.delete(files).where(eq(files.id, fileId));
  return removed.map(({ objectId }) => objectId);
}

/**
 * Deletes single versions of the page's files, and files left without any. Can't be undone. The
 * numbers are never used again.
 */
export async function removeFileVersions(
  tx: Transaction,
  actor: Actor,
  page: PageRef,
  versions: { id: string; fileId: string; number: number }[],
): Promise<void> {
  const objectIds: string[] = [];
  for (const { id, fileId, number } of versions) {
    // Lets the append-only trigger accept deletion of this version, in this transaction only.
    await tx.execute(sql`select set_config('scribehall.removing_file_version', ${id}, true)`);
    const removed = await tx
      .delete(fileVersions)
      .where(eq(fileVersions.id, id))
      .returning({ objectId: fileVersions.storedObjectId });
    await tx.execute(sql`select set_config('scribehall.removing_file_version', '', true)`);
    objectIds.push(...removed.map(({ objectId }) => objectId));
    await auditFile(tx, actor, { type: "file", id: fileId }, page, "files.version-removed", {
      pageId: page.id,
      number,
    });
  }
  const fileIds = [...new Set(versions.map(({ fileId }) => fileId))];
  if (fileIds.length > 0) {
    const empty = await tx
      .select({ id: files.id })
      .from(files)
      .where(
        and(
          inArray(files.id, fileIds),
          notExists(
            tx
              .select({ id: fileVersions.id })
              .from(fileVersions)
              .where(eq(fileVersions.fileId, files.id)),
          ),
        ),
      );
    await purgeFileRows(
      tx,
      actor,
      page,
      empty.map(({ id }) => id),
    );
  }
  await releaseObjects(tx, objectIds);
}

/** Deletes files, their names and all their versions. Can't be undone. */
export async function purgeFileRows(
  tx: Transaction,
  actor: Actor | "system",
  page: PageRef,
  fileIds: string[],
): Promise<void> {
  const objectIds: string[] = [];
  for (const id of fileIds) {
    await auditFile(tx, actor, { type: "file", id }, page, "files.purged", { pageId: page.id });
    objectIds.push(...(await deleteFileRow(tx, id)));
  }
  await releaseObjects(tx, objectIds);
}

/** A purged page takes its files with it. */
export async function purgeFilesOfPage(
  tx: Transaction,
  actor: Actor | "system",
  page: PageRef,
): Promise<void> {
  const rows = await tx.select({ id: files.id }).from(files).where(eq(files.pageId, page.id));
  await purgeFileRows(
    tx,
    actor,
    page,
    rows.map(({ id }) => id),
  );
}
