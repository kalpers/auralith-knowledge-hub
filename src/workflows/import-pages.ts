import { createHash, randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";

import type { Database } from "@/db";
import { pages, spaces } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import { runIdempotent } from "@/infrastructure/idempotency/run-idempotent";
import { withTransaction, type Transaction } from "@/infrastructure/transactions/with-transaction";
import { writeAuditEvent } from "@/modules/auditing/write-audit-event";
import { previewOf } from "@/modules/files/file-rules";
import { attachObject, recordObject, releaseObject, storeObject, type StoreServices, type StoredBytes } from "@/modules/files/stored-files";
import { importedContent, type ImportPlan, type PlacedFile } from "@/modules/import-export/import-plan";
import { authorizeImport, findClashes, type ImportPlace, type Upload } from "@/modules/import-export/imports";
import { NameSet, safeName } from "@/modules/import-export/names";
import { claimRun } from "@/modules/import-export/running";
import { readUploadsInWorker } from "@/modules/import-export/worker-pool";
import { insertImportedPage, publishCopy } from "@/modules/pages/pages";
import { pagePath } from "@/modules/pages/page-path";
import { titleInput } from "@/modules/pages/titles";
import type { Actor } from "@/modules/permissions/authorize";

export const IMPORT_NOTE = "Imported";

/** A page of the import can't be read (D20). Its key is in the list. */
export class ImportInvalidError extends AppError {
  constructor(readonly keys: string[]) {
    super("validation_failed");
  }
}

/** Titles used in the space, or twice in the import. The preview has the same list (D15). */
export class ImportClashError extends AppError {
  constructor(readonly keys: string[]) {
    super("conflict");
  }
}

export type ImportInput = ImportPlace & {
  uploads: Upload[];
  /** Chosen titles by page key. Others keep the one the preview showed. */
  titles: Record<string, string>;
  publish: boolean;
  key: string;
};

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/**
 * Imports Markdown files or a ZIP as new pages under a page or at a space's top level (14.2). Files
 * are stored first, outside any transaction. Then one transaction makes, attaches and publishes
 * everything, or nothing (D18). Stored files not used in the end are released.
 */
export async function importPages(
  database: Database,
  services: StoreServices,
  actor: Actor | null,
  input: ImportInput,
): Promise<{ pageId: string; path: string }> {
  const { user, fileBytes } = await withTransaction(database, (tx) => authorizeImport(tx, actor, input));
  const release = claimRun(user.id);
  const stored = new Map<string, { objectId: string; found: StoredBytes }>();
  let used = false;
  try {
    // Read in a worker thread (D25).
    const plan = await readUploadsInWorker(input.uploads, fileBytes);
    const invalid = plan.pages.filter((page) => page.problem).map(({ key }) => key);
    if (invalid.length > 0) throw new ImportInvalidError(invalid);
    const titles = plan.pages.map((page) => titleInput.parse(input.titles[page.key] ?? page.title));

    for (const [path, bytes] of plan.files) {
      stored.set(path, await storeObject(database, services, user, fileBytes, (async function* () {
        yield bytes;
      })()));
    }
    const request = {
      spaceId: input.spaceId,
      parentId: input.parentId,
      publish: input.publish,
      titles,
      pages: plan.pages.map(({ key }) => key),
      files: [...plan.files].map(([path, bytes]) => [path, sha256(bytes)]),
      sources: plan.pages.map(({ source }) => source),
    };
    // Whether this request made the pages, rather than finding a repeat's result.
    let made = false;
    const result = await withTransaction(database, async (tx) => {
      made = false;
      await authorizeImport(tx, actor, input);
      return runIdempotent(tx, {
        organizationId: user.organizationId,
        actorUserId: user.id,
        operation: "pages.import",
        key: input.key,
        input: request,
        authorize: async () => void (await authorizeImport(tx, actor, input)),
        execute: async () => {
          const pageId = await makePages(tx, actor!, user.organizationId, input, plan, titles, stored);
          made = true;
          return { pageId };
        },
      });
    });
    // Only once committed do the pages hold the files.
    used = made;
    const [page] = await database
      .select({ spaceId: pages.spaceId, slug: pages.slug })
      .from(pages)
      .where(eq(pages.id, result.pageId));
    if (!page) throw new AppError("not_found");
    return { pageId: result.pageId, path: pagePath(page) };
  } finally {
    // A repeat, a refusal or a failure leaves what this request stored unused.
    if (!used) for (const { objectId } of stored.values()) await releaseObject(database, objectId);
    release();
  }
}

async function makePages(
  tx: Transaction,
  actor: Actor,
  organizationId: string,
  input: ImportInput,
  plan: ImportPlan,
  titles: string[],
  stored: Map<string, { objectId: string; found: StoredBytes }>,
): Promise<string> {
  // Checked again in the transaction, which holds the space's lock.
  const clashes = await findClashes(tx, input.spaceId, titles);
  const clashing = plan.pages.filter((_, index) => clashes[index]).map(({ key }) => key);
  if (clashing.length > 0) throw new ImportClashError(clashing);
  for (const [, { objectId, found }] of stored) {
    if (!(await recordObject(tx, objectId, found))) throw new AppError("storage_unavailable");
  }

  const pageIds = new Map(plan.pages.map(({ key }) => [key, randomUUID()]));
  let fileCount = 0;
  for (const [index, planned] of plan.pages.entries()) {
    // Each page has its own copy of a file it uses, sharing the stored bytes.
    const placed = new Map<string, PlacedFile & { name: string }>();
    const names = new NameSet();
    for (const path of planned.files) {
      const kind = previewOf(stored.get(path)!.found.kind);
      placed.set(path, {
        fileId: randomUUID(),
        shown: kind === "image" ? "image" : kind === "video" ? "video" : "file",
        name: names.take(safeName(path.split("/").at(-1)!)),
      });
    }
    const page = await insertImportedPage(tx, actor, {
      id: pageIds.get(planned.key)!,
      organizationId,
      spaceId: input.spaceId,
      parentId: planned.parentKey ? pageIds.get(planned.parentKey)! : input.parentId,
      title: titles[index],
      content: importedContent(plan, planned, pageIds, placed),
    });
    for (const [path, file] of placed) {
      await attachObject(tx, actor, page, {
        name: file.name,
        place: "editor",
        objectId: stored.get(path)!.objectId,
        fileId: file.fileId,
      });
      fileCount += 1;
    }
  }
  if (input.publish) {
    for (const { key } of plan.pages) await publishCopy(tx, actor, { pageId: pageIds.get(key)!, note: IMPORT_NOTE });
  }

  const [space] = await tx.select({ sbuId: spaces.sbuId }).from(spaces).where(eq(spaces.id, input.spaceId));
  await writeAuditEvent(tx, {
    organizationId,
    event: "pages.imported",
    actor: { type: "user", userId: actor.userId },
    target: input.parentId ? { type: "page", id: input.parentId } : { type: "space", id: input.spaceId },
    sbuId: space.sbuId,
    details: { spaceId: input.spaceId, pages: plan.pages.length, files: fileCount, published: input.publish },
    requestId: actor.requestId,
  });
  return pageIds.get(plan.pages[0].key)!;
}
