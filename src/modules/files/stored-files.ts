import { createHash } from "node:crypto";
import type { Readable } from "node:stream";

import { eq, sql } from "drizzle-orm";

import type { Database } from "@/db";
import { files, fileVersions, storedObjects } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import type { FileStorageService } from "@/infrastructure/files/file-storage";
import { logger } from "@/infrastructure/logging/logger";
import type { Scanner } from "@/infrastructure/scanning/clamav";
import { withTransaction, type Transaction } from "@/infrastructure/transactions/with-transaction";
import type { Actor } from "@/modules/permissions/authorize";
import type { PageRow } from "@/modules/permissions/page-access";
import { refreshFileEntry } from "@/modules/search/entries";

import { detectKind, detectSize, HEAD_BYTES } from "./detect-kind";
import { auditFile } from "./file-audit";
import { fileNameKey } from "./file-rules";
import type { ShownFile } from "./file-views";
import { assertRoomForFile, findByName, releaseObjects, showFile } from "./page-files";

// Parts of commands that store a file's bytes, outside any transaction, and then attach them to a
// page in the caller's transaction. Uploads and imports use them. Callers authorize first.

export type StoreServices = { storage: FileStorageService; scanner: Scanner | undefined };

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

export type StoredBytes = {
  size: number;
  kind: string;
  checksum: string;
  width: number | null;
  height: number | null;
  scan: "none" | "clean";
};

async function storeBytes(
  { storage, scanner }: StoreServices,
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

/**
 * Stores a body as a new object, which is known before anything is stored, so nothing left behind
 * is lost track of. Refused or failed bytes are removed again.
 */
export async function storeObject(
  database: Database,
  services: StoreServices,
  user: { id: string; organizationId: string },
  limit: number,
  body: AsyncIterable<Uint8Array>,
): Promise<{ objectId: string; found: StoredBytes }> {
  const [object] = await database
    .insert(storedObjects)
    .values({ organizationId: user.organizationId, uploadedByUserId: user.id })
    .returning();
  try {
    return { objectId: object.id, found: await storeBytes(services, object.key, limit, body) };
  } catch (error) {
    await releaseObject(database, object.id);
    throw error;
  }
}

/** Records what was found in stored bytes. False if it was removed as left over meanwhile. */
export async function recordObject(tx: Transaction, objectId: string, found: StoredBytes): Promise<boolean> {
  const [object] = await tx.update(storedObjects).set(found).where(eq(storedObjects.id, objectId)).returning();
  return Boolean(object);
}

/**
 * Adds a stored object to an authorized, locked page as a file, or a new version of the file with
 * that name. Its details are recorded already.
 */
export async function attachObject(
  tx: Transaction,
  actor: Actor,
  page: PageRow,
  input: { name: string; place: "editor" | "list"; objectId: string; fileId?: string },
): Promise<ShownFile> {
  const [object] = await tx.select().from(storedObjects).where(eq(storedObjects.id, input.objectId));
  if (!object?.kind) throw new AppError("storage_unavailable");
  const existing = await findByName(tx, page.id, input.name);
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
          ...(input.fileId && { id: input.fileId }),
          organizationId: page.organizationId,
          pageId: page.id,
          name: input.name,
          nameKey: fileNameKey(input.name),
        })
        .returning();
  await tx.insert(fileVersions).values({
    organizationId: page.organizationId,
    fileId: file.id,
    number,
    storedObjectId: input.objectId,
    visibleToReaders: input.place === "list",
    addedIn: input.place,
    uploadedByUserId: actor.userId,
  });
  await refreshFileEntry(tx, file.id);
  const target = { type: "file" as const, id: file.id };
  if (existing) {
    await auditFile(tx, actor, target, page, "files.replaced", { pageId: page.id, number });
  } else {
    await auditFile(tx, actor, target, page, "files.added", { pageId: page.id });
  }
  return showFile(file, number, object, number);
}

export async function releaseObject(database: Database, objectId: string): Promise<void> {
  try {
    await withTransaction(database, (tx) => releaseObjects(tx, [objectId]));
  } catch (error) {
    // The hourly cleanup will find it.
    logger.error("Removing a refused file failed", { error });
  }
}
