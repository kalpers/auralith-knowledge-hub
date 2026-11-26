import { createHash } from "node:crypto";
import type { Readable } from "node:stream";

import { and, eq, notExists, sql } from "drizzle-orm";

import type { Database } from "@/db";
import { files, fileVersions, pages, storedObjects } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import type { FileStorageService } from "@/infrastructure/files/file-storage";
import { logger } from "@/infrastructure/logging/logger";
import type { Scanner } from "@/infrastructure/scanning/clamav";
import { withTransaction } from "@/infrastructure/transactions/with-transaction";
import type { Actor } from "@/modules/permissions/authorize";
import { requirePagePermission } from "@/modules/permissions/page-access";
import { refreshFileEntry } from "@/modules/search/entries";

import { detectKind, detectSize, HEAD_BYTES } from "./detect-kind";
import { auditFile } from "./file-audit";
import { fileNameKey, generatedName, MAX_UPLOADS_AT_ONCE } from "./file-rules";
import type { ShownFile } from "./file-views";
import { assertRoomForFile, findByName, maxFileMegabytes, releaseObjects, showFile } from "./page-files";

const MEGABYTE = 1024 * 1024;
const LEFTOVER_BATCH = 100;

export type UploadServices = { storage: FileStorageService; scanner: Scanner | undefined };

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

/** Passes a body on while counting it, so it is never held in memory. */
class Inspection {
  size = 0;
  failure: unknown;
  private readonly hash = createHash("sha256");
  private readonly parts: Uint8Array[] = [];
  private kept = 0;

  constructor(private readonly limit: number) {}

  async *pass(body: AsyncIterable<Uint8Array>): AsyncGenerator<Uint8Array> {
    try {
      for await (const chunk of body) {
        this.size += chunk.length;
        if (this.size > this.limit) throw new AppError("too_large");
        this.hash.update(chunk);
        if (this.kept < HEAD_BYTES) {
          const part = chunk.slice(0, HEAD_BYTES - this.kept);
          this.parts.push(part);
          this.kept += part.length;
        }
        yield chunk;
      }
    } catch (error) {
      // Kept here, because storage may report it as its own.
      this.failure = error;
      throw error;
    }
  }

  get head(): Uint8Array {
    return Buffer.concat(this.parts);
  }

  get checksum(): string {
    return this.hash.digest("hex");
  }
}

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
    // Known before anything is stored, so nothing left behind is lost track of.
    const [object] = await database
      .insert(storedObjects)
      .values({ organizationId: user.organizationId, uploadedByUserId: user.id })
      .returning();
    try {
      const found = await storeBytes(services, object.key, limit, input.body);
      return await attach(database, actor!, input, object.id, found);
    } catch (error) {
      await release(database, object.id);
      if (error instanceof AppError && error.code === "infected") {
        await auditInfected(database, actor!, input.pageId);
      }
      throw error;
    }
  } finally {
    const left = (running.get(user.id) ?? 1) - 1;
    if (left > 0) running.set(user.id, left);
    else running.delete(user.id);
  }
}

type StoredBytes = {
  size: number;
  kind: string;
  checksum: string;
  width: number | null;
  height: number | null;
  scan: "none" | "clean";
};

async function storeBytes(
  { storage, scanner }: UploadServices,
  key: string,
  limit: number,
  body: AsyncIterable<Uint8Array>,
): Promise<StoredBytes> {
  const inspection = new Inspection(limit);
  try {
    await storage.write(key, inspection.pass(body));
  } catch (error) {
    if (inspection.failure instanceof AppError) throw inspection.failure;
    // The person left, or their connection did.
    if (inspection.failure) throw new AppError("validation_failed");
    logger.error("Storing a file failed", { error });
    throw new AppError("storage_unavailable");
  }
  if (scanner) {
    let clean: boolean;
    let stored: Readable | undefined;
    try {
      stored = await storage.read(key);
      clean = await scanner(stored);
    } catch (error) {
      logger.error("Scanning a file failed", { error });
      throw new AppError("scanner_unavailable");
    } finally {
      stored?.destroy();
    }
    if (!clean) throw new AppError("infected");
  }
  const { head, size } = inspection;
  const kind = await detectKind(head, head.length === size);
  const measured = detectSize(head, kind);
  return {
    size,
    kind,
    checksum: inspection.checksum,
    width: measured?.width ?? null,
    height: measured?.height ?? null,
    scan: scanner ? "clean" : "none",
  };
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
    const { user, page } = await requirePagePermission(tx, actor, input.pageId, "page.edit", {
      lock: "page",
    });
    const [object] = await tx
      .update(storedObjects)
      .set(found)
      .where(eq(storedObjects.id, objectId))
      .returning();
    // Removed as left over. It took longer than a day.
    if (!object) throw new AppError("storage_unavailable");

    const name = input.unnamed ? generatedName(found.kind) : input.name;
    const existing = await findByName(tx, page.id, name);
    const number = existing ? existing.newestVersion + 1 : 1;
    if (!existing) await assertRoomForFile(tx, page.id);
    const [file] = existing
      ? await tx
          .update(files)
          .set({ newestVersion: number, version: sql`${files.version} + 1` })
          .where(eq(files.id, existing.id))
          .returning()
      : await tx
          .insert(files)
          .values({
            organizationId: page.organizationId,
            pageId: page.id,
            name,
            nameKey: fileNameKey(name),
          })
          .returning();
    await tx.insert(fileVersions).values({
      organizationId: page.organizationId,
      fileId: file.id,
      number,
      storedObjectId: objectId,
      visibleToReaders: input.place === "list",
      addedIn: input.place,
      uploadedByUserId: user.id,
    });
    await refreshFileEntry(tx, file.id);
    const target = { type: "file" as const, id: file.id };
    if (existing) {
      await auditFile(tx, actor, target, page, "files.replaced", { pageId: page.id, number });
    } else {
      await auditFile(tx, actor, target, page, "files.added", { pageId: page.id });
    }
    return showFile(file, number, object, number);
  });
}

async function release(database: Database, objectId: string): Promise<void> {
  try {
    await withTransaction(database, (tx) => releaseObjects(tx, [objectId]));
  } catch (error) {
    // The hourly cleanup will find it.
    logger.error("Removing a refused file failed", { error });
  }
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
