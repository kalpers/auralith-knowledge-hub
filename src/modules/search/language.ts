import { eq } from "drizzle-orm";

import type { Database } from "@/db";
import { organizations } from "@/db/schema";
import { withTransaction } from "@/infrastructure/transactions/with-transaction";
import { writeAuditEvent } from "@/modules/auditing/write-audit-event";
import { requirePermission, type Actor } from "@/modules/permissions/authorize";

import { rebuildVectors } from "./entries";
import { SEARCH_LANGUAGES, type SearchLanguage } from "./search-rules";

/**
 * For organization admins (8.6). Every row is rebuilt in the new language in the same transaction,
 * which waits for writes in progress. Audited.
 */
export async function setSearchLanguage(
  database: Database,
  actor: Actor | null,
  language: SearchLanguage,
): Promise<void> {
  await withTransaction(database, async (tx) => {
    const user = await requirePermission(tx, actor, "organization.manage-settings");
    if (!SEARCH_LANGUAGES.includes(language)) throw new Error("Unknown search language");
    const [current] = await tx
      .select({ language: organizations.searchLanguage })
      .from(organizations)
      .where(eq(organizations.id, user.organizationId))
      .for("update");
    if (current.language === language) return;
    await tx
      .update(organizations)
      // Saved apart from the other settings, so it doesn't make their form out of date.
      .set({ searchLanguage: language })
      .where(eq(organizations.id, user.organizationId));
    await rebuildVectors(tx, user.organizationId, language);
    await writeAuditEvent(tx, {
      organizationId: user.organizationId,
      event: "organization.search-language-changed",
      actor: { type: "user", userId: user.id },
      target: { type: "organization", id: user.organizationId },
      details: { language },
      requestId: actor!.requestId,
    });
  });
}
