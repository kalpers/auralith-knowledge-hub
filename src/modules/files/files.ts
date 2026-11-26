import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";

import type { Database } from "@/db";
import { files, fileVersions, storedObjects, users } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import { updateVersioned } from "@/infrastructure/transactions/update-versioned";
import { withTransaction, type Transaction } from "@/infrastructure/transactions/with-transaction";
import type { Actor } from "@/modules/permissions/authorize";
import { readableVersions, requireFilePermission } from "@/modules/permissions/file-access";
import { requirePagePermission, type PagePermission } from "@/modules/permissions/page-access";
import { refreshFileEntry } from "@/modules/search/entries";

import { auditFile } from "./file-audit";
import { fileNameKey } from "./file-rules";
import { fileKey, type FileReference, type FileView, type ShownFile } from "./file-views";
import {
  assertRoomForFile,
  findByName,
  freeName,
  holdObject,
  maxFileMegabytes,
  resolveFiles,
  showFile,
} from "./page-files";

export type ListedFile = {
  id: string;
  name: string;
  version: number;
  /** Newest first. */
  versions: { view: ShownFile; uploadedAt: Date; uploadedBy: string; draftOnly: boolean }[];
};

/** A page's files, with the versions the actor may see. */
export async function listPageFiles(
  database: Database,
  actor: Actor | null,
  pageId: string,
): Promise<{ files: ListedFile[]; maxFileMegabytes: number }> {
  return withTransaction(database, async (tx) => {
    const { user, page, permissions } = await requirePagePermission(tx, actor, pageId, "page.view");
    const rows = await tx
      .select({ file: files, version: fileVersions, object: storedObjects, by: users.name })
      .from(fileVersions)
      .innerJoin(files, eq(files.id, fileVersions.fileId))
      .innerJoin(storedObjects, eq(storedObjects.id, fileVersions.storedObjectId))
      .innerJoin(users, eq(users.id, fileVersions.uploadedByUserId))
      .where(
        and(eq(files.pageId, page.id), isNull(files.trashedAt), readableVersions(permissions)),
      )
      .orderBy(asc(files.nameKey), asc(files.id), desc(fileVersions.number));
    const listed = new Map<string, ListedFile>();
    for (const { file, version, object, by } of rows) {
      const entry: ListedFile = listed.get(file.id) ?? {
        id: file.id,
        name: file.name,
        version: file.version,
        versions: [],
      };
      listed.set(file.id, entry);
      const newest = entry.versions[0]?.view.number ?? version.number;
      entry.versions.push({
        view: showFile(file, version.number, object, newest),
        uploadedAt: version.createdAt,
        uploadedBy: by,
        draftOnly: !version.visibleToReaders,
      });
    }
    return {
      files: [...listed.values()],
      maxFileMegabytes: await maxFileMegabytes(tx, user.organizationId),
    };
  });
}

/** What the editor shows of files in the text. Those of other pages aren't found. */
export async function getFileViews(
  database: Database,
  actor: Actor | null,
  input: { pageId: string; references: FileReference[] },
): Promise<FileView[]> {
  return withTransaction(database, async (tx) => {
    const { page, permissions } = await requirePagePermission(tx, actor, input.pageId, "page.edit");
    return Object.values(await resolveFiles(tx, page.id, permissions, input.references));
  });
}

async function findVersion(
  tx: Transaction,
  permissions: Set<PagePermission>,
  { fileId, number }: FileReference,
) {
  const [found] = await tx
    .select({ object: storedObjects })
    .from(fileVersions)
    .innerJoin(storedObjects, eq(storedObjects.id, fileVersions.storedObjectId))
    .where(
      and(
        eq(fileVersions.fileId, fileId),
        eq(fileVersions.number, number),
        readableVersions(permissions),
      ),
    );
  if (!found) throw new AppError("not_found");
  return found.object;
}

/** For a download. Checked each time. */
export async function openFile(
  database: Database,
  actor: Actor | null,
  reference: FileReference,
) {
  return withTransaction(database, async (tx) => {
    const { file, permissions } = await requireFilePermission(
      tx,
      actor,
      reference.fileId,
      "page.view",
    );
    const object = await findVersion(tx, permissions, reference);
    return {
      name: file.name,
      kind: object.kind!,
      size: object.size!,
      objectId: object.id,
      key: object.key,
    };
  });
}

/** A name in use on the page is a conflict. */
export async function renameFile(
  database: Database,
  actor: Actor | null,
  input: { fileId: string; name: string; expectedVersion: number },
): Promise<void> {
  await withTransaction(database, async (tx) => {
    const { page, file } = await requireFilePermission(tx, actor, input.fileId, "page.edit", {
      lock: "page",
    });
    const holder = await findByName(tx, page.id, input.name);
    if (holder && holder.id !== file.id) throw new AppError("conflict");
    await updateVersioned(
      tx,
      files,
      { id: file.id, expectedVersion: input.expectedVersion },
      { name: input.name, nameKey: fileNameKey(input.name) },
    );
    await refreshFileEntry(tx, file.id);
    await auditFile(tx, actor!, { type: "file", id: file.id }, page, "files.renamed", {
      pageId: page.id,
    });
  });
}

export async function trashFile(
  database: Database,
  actor: Actor | null,
  input: { fileId: string; expectedVersion: number },
): Promise<void> {
  await withTransaction(database, async (tx) => {
    const { user, page, file } = await requireFilePermission(
      tx,
      actor,
      input.fileId,
      "page.delete",
      { lock: "page" },
    );
    await updateVersioned(
      tx,
      files,
      { id: file.id, expectedVersion: input.expectedVersion },
      { trashedAt: sql`now()`, trashedByUserId: user.id },
    );
    await auditFile(tx, actor!, { type: "file", id: file.id }, page, "files.trashed", {
      pageId: page.id,
    });
  });
}

/** Gives a page its own copy of a file pasted from another. Only for people who can see that file. */
export async function copyFileToPage(
  database: Database,
  actor: Actor | null,
  input: { pageId: string } & FileReference,
): Promise<FileView> {
  return withTransaction(database, async (tx) => {
    const { user, page: target } = await requirePagePermission(
      tx,
      actor,
      input.pageId,
      "page.edit",
      { lock: "page" },
    );
    const { file, permissions } = await requireFilePermission(
      tx,
      actor,
      input.fileId,
      "page.view",
    );
    const object = await findVersion(tx, permissions, input);
    // It is this page's own already.
    if (file.pageId === target.id) {
      return (await resolveFiles(tx, target.id, permissions, [input]))[fileKey(input)];
    }
    await assertRoomForFile(tx, target.id);
    if (!(await holdObject(tx, object.id))) throw new AppError("not_found");
    const name = await freeName(tx, target.id, file.name);
    const [made] = await tx
      .insert(files)
      .values({
        organizationId: target.organizationId,
        pageId: target.id,
        name,
        nameKey: fileNameKey(name),
      })
      .returning();
    await tx.insert(fileVersions).values({
      organizationId: target.organizationId,
      fileId: made.id,
      number: 1,
      storedObjectId: object.id,
      visibleToReaders: false,
      addedIn: "editor",
      uploadedByUserId: user.id,
    });
    await refreshFileEntry(tx, made.id);
    await auditFile(tx, actor!, { type: "file", id: made.id }, target, "files.copied", {
      pageId: target.id,
      fromFileId: file.id,
    });
    return showFile(made, 1, object, 1);
  });
}
