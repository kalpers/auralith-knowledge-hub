import { and, eq, type SQL } from "drizzle-orm";

import { files, fileVersions } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import type { Transaction } from "@/infrastructure/transactions/with-transaction";

import { requireUser, type Actor } from "./authorize";
import { requirePagePermission, type AuthorizedPage, type PagePermission } from "./page-access";

export type FileRow = typeof files.$inferSelect;

/**
 * Which versions of a page's files someone who can view the page may see. Those added while editing
 * are only for people who can edit, until a published version of the page uses them.
 */
export function readableVersions(permissions: Set<PagePermission>): SQL | undefined {
  return permissions.has("page.edit") ? undefined : eq(fileVersions.visibleToReaders, true);
}

/** Missing, trashed and purged files, and those the actor may not see, are all not found. */
export async function requireFilePermission(
  tx: Transaction,
  actor: Actor | null,
  fileId: string,
  permission: PagePermission,
  options: { lock?: "page" } = {},
): Promise<AuthorizedPage & { file: FileRow }> {
  const load = async () => (await tx.select().from(files).where(eq(files.id, fileId)))[0];
  const found = await load();
  if (!found) {
    await requireUser(tx, actor);
    throw new AppError("not_found");
  }
  const authorized = await requirePagePermission(tx, actor, found.pageId, "page.view", options);
  // As it is now that the page is locked.
  const file = options.lock ? await load() : found;
  if (!file || file.trashedAt) throw new AppError("not_found");
  const [readable] = await tx
    .select({ id: fileVersions.id })
    .from(fileVersions)
    .where(and(eq(fileVersions.fileId, file.id), readableVersions(authorized.permissions)))
    .limit(1);
  if (!readable) throw new AppError("not_found");
  if (!authorized.permissions.has(permission)) throw new AppError("forbidden");
  return { ...authorized, file };
}
