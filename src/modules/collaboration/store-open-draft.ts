import { collaborationUrl } from "@/config/runtime";
import type { Database } from "@/db";
import { AppError } from "@/infrastructure/errors/app-error";
import {
  assertNotInTransaction,
  withTransaction,
} from "@/infrastructure/transactions/with-transaction";
import type { Actor } from "@/modules/permissions/authorize";
import { requirePagePermission } from "@/modules/permissions/page-access";

import { createLiveToken } from "./live-tokens";

/**
 * Has the collaboration process store what editors have typed, before a command uses the draft. The
 * command then checks permission again in its own transaction.
 */
export async function storeOpenDraft(
  database: Database,
  actor: Actor | null,
  pageId: string,
): Promise<void> {
  await withTransaction(database, (tx) => requirePagePermission(tx, actor, pageId, "page.edit"));
  assertNotInTransaction();
  let stored = false;
  try {
    const response = await fetch(collaborationUrl("/internal/store"), {
      method: "POST",
      headers: { Authorization: `Bearer ${createLiveToken({ use: "store", pageId })}` },
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    stored = response.ok;
  } catch {
    // Not reachable, which is the same to the caller.
  }
  if (!stored) throw new AppError("unavailable");
}
