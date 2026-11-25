import { and, eq } from "drizzle-orm";

import type { Database } from "@/db";
import { pageDrafts } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import { withTransaction } from "@/infrastructure/transactions/with-transaction";
import { SCHEMA_VERSION } from "@/modules/pages/content";
import type { Actor } from "@/modules/permissions/authorize";
import { requirePagePermission } from "@/modules/permissions/page-access";

import { liveDocumentName } from "./live-protocol";
import { createLiveToken } from "./live-tokens";

/** Lets a browser connect to a page's draft. The connection is checked again when it opens. */
export async function getLiveToken(
  database: Database,
  actor: Actor | null,
  input: { pageId: string; schemaVersion: number },
): Promise<{ token: string; documentName: string }> {
  return withTransaction(database, async (tx) => {
    const { user, page } = await requirePagePermission(tx, actor, input.pageId, "page.edit");
    // An editor of another schema would delete what it doesn't know.
    if (input.schemaVersion !== SCHEMA_VERSION) throw new AppError("conflict");
    const [draft] = await tx
      .select({ generation: pageDrafts.generation })
      .from(pageDrafts)
      .where(eq(pageDrafts.pageId, page.id));
    return {
      documentName: liveDocumentName(page.id, draft.generation),
      token: createLiveToken({
        use: "connect",
        pageId: page.id,
        generation: draft.generation,
        schemaVersion: input.schemaVersion,
        userId: user.id,
        sessionId: actor!.sessionId,
      }),
    };
  });
}

/** Whether a person may edit this generation of a page's draft now. Throws unless they may. */
export async function requireLiveAccess(
  database: Database,
  actor: Actor | null,
  key: { pageId: string; generation: number },
): Promise<{ id: string; name: string }> {
  return withTransaction(database, async (tx) => {
    const { user, page } = await requirePagePermission(tx, actor, key.pageId, "page.edit");
    const [draft] = await tx
      .select({ id: pageDrafts.id })
      .from(pageDrafts)
      .where(and(eq(pageDrafts.pageId, page.id), eq(pageDrafts.generation, key.generation)));
    if (!draft) throw new AppError("not_found");
    return { id: user.id, name: user.name };
  });
}
