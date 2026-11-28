import { and, eq, notExists, sql } from "drizzle-orm";

import type { Database } from "@/db";
import { fileVersions, pages, storedObjects } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import { withTransaction } from "@/infrastructure/transactions/with-transaction";
import type { Actor } from "@/modules/permissions/authorize";
import { requirePagePermission } from "@/modules/permissions/page-access";

import { auditFile } from "./file-audit";
import { generatedName, MAX_UPLOADS_AT_ONCE } from "./file-rules";
import type { ShownFile } from "./file-views";
import { maxFileMegabytes, releaseObjects } from "./page-files";
import {
  attachObject,
  recordObject,
  releaseObject,
  storeObject,
  type StoreServices,
  type StoredBytes,
} from "./stored-files";

const MEGABYTE = 1024 * 1024;
const LEFTOVER_BATCH = 100;

export type UploadServices = StoreServices;

export type UploadInput = {
  pageId: string;
  name: string;
  /** A pasted image has no name of its own. */
  unnamed: boolean;
  /** In the editor, readers see it once a published version uses it. In the list, at once. */
  place: "editor" | "list";
  declaredSize?: number;
  body: AsyncIterable<Uint8Array>;
};

// Exactly one web process runs, so counting here is enough. On globalThis for dev-server reloads.
const store = globalThis as typeof globalThis & { scribehallUploads?: Map<string, number> };
const running = (store.scribehallUploads ??= new Map<string, number>());

/** Adds a file to a page, or a new version of the file with that name. */
export async function uploadFile(
  database: Database,
  services: UploadServices,
  actor: Actor | null,
  input: UploadInput,
): Promise<ShownFile> {
  const { user, limit } = await withTransaction(database, async (tx) => {
    const authorized = await requirePagePermission(tx, actor, input.pageId, "page.edit");
    const megabytes = await maxFileMegabytes(tx, authorized.user.organizationId);
    return { user: authorized.user, limit: megabytes * MEGABYTE };
  });
  if ((input.declaredSize ?? 0) > limit) throw new AppError("too_large");

  const others = running.get(user.id) ?? 0;
  if (others >= MAX_UPLOADS_AT_ONCE) throw new AppError("too_many");
  running.set(user.id, others + 1);
  try {
    let stored: { objectId: string; found: StoredBytes };
    try {
      stored = await storeObject(database, services, user, limit, input.body);
    } catch (error) {
      if (error instanceof AppError && error.code === "infected") {
        await auditInfected(database, actor!, input.pageId);
      }
      throw error;
    }
    try {
      return await attach(database, actor!, input, stored.objectId, stored.found);
    } catch (error) {
      await releaseObject(database, stored.objectId);
      throw error;
    }
  } finally {
    const left = (running.get(user.id) ?? 1) - 1;
    if (left > 0) running.set(user.id, left);
    else running.delete(user.id);
  }
}

/** Permission is checked again, because storing can take long. */
async function attach(
  database: Database,
  actor: Actor,
  input: UploadInput,
  objectId: string,
  found: StoredBytes,
): Promise<ShownFile> {
  return withTransaction(database, async (tx) => {
    const { page } = await requirePagePermission(tx, actor, input.pageId, "page.edit", {
      lock: "page",
    });
    // Removed as left over. It took longer than a day.
    if (!(await recordObject(tx, objectId, found))) throw new AppError("storage_unavailable");
    const name = input.unnamed ? generatedName(found.kind) : input.name;
    return attachObject(tx, actor, page, { name, place: input.place, objectId });
  });
}

/** Recorded even if they have lost access meanwhile. */
async function auditInfected(database: Database, actor: Actor, pageId: string): Promise<void> {
  await withTransaction(database, async (tx) => {
    const [page] = await tx.select().from(pages).where(eq(pages.id, pageId));
    if (!page) return;
    await auditFile(tx, actor, { type: "page", id: pageId }, page, "files.refused-infected", {});
  });
}

/** For the hourly cleanup: uploads that were never attached, as after a crash. */
export async function removeLeftoverUploads(database: Database): Promise<number> {
  const due = await database
    .select({ id: storedObjects.id })
    .from(storedObjects)
    .where(
      and(
        sql`${storedObjects.createdAt} < clock_timestamp() - interval '24 hours'`,
        notExists(
          database
            .select({ id: fileVersions.id })
            .from(fileVersions)
            .where(eq(fileVersions.storedObjectId, storedObjects.id)),
        ),
      ),
    )
    .limit(LEFTOVER_BATCH);
  let removed = 0;
  for (const { id } of due) {
    removed += await withTransaction(database, (tx) => releaseObjects(tx, [id]));
  }
  return removed;
}
