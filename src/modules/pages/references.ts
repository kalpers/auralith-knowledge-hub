import { and, inArray } from "drizzle-orm";

import { pages } from "@/db/schema";
import type { Transaction } from "@/infrastructure/transactions/with-transaction";
import { resolveDrawingIcons } from "@/modules/drawing-icons/drawing-icons";
import { resolveFiles } from "@/modules/files/page-files";
import { resolveEmbeds } from "@/modules/organization/embed-sites";
import { pageFilter, type PagePermission } from "@/modules/permissions/page-access";

import {
  embedUrls,
  fileReferences,
  linkedPageIds,
  namedUserIds,
  uploadedIconIds,
  type PageContent,
} from "./content";
import { resolvePeople } from "./page-people";
import { pagePath } from "./page-path";

/** Where a link to each page leads, for pages the user can view. */
export async function resolveLinks(
  tx: Transaction,
  userId: string,
  pageIds: string[],
): Promise<Record<string, string>> {
  if (pageIds.length === 0) return {};
  const rows = await tx
    .select({ id: pages.id, spaceId: pages.spaceId, slug: pages.slug })
    .from(pages)
    .where(and(inArray(pages.id, pageIds), pageFilter(userId, "page.view")));
  return Object.fromEntries(rows.map((row) => [row.id, pagePath(row)]));
}

/** Links, people, embeds and files that content refers to, as far as the user may see them. */
export async function resolveContentReferences(
  tx: Transaction,
  user: { id: string; organizationId: string },
  page: { id: string; permissions: Set<PagePermission> },
  content: PageContent,
) {
  return {
    files: await resolveFiles(tx, page.id, page.permissions, fileReferences(content)),
    links: await resolveLinks(tx, user.id, linkedPageIds(content)),
    people: await resolvePeople(tx, user.organizationId, namedUserIds(content)),
    embeds: await resolveEmbeds(tx, user.organizationId, embedUrls(content)),
    // Uploaded icons are the organization's, sent only with the drawings that use them (Phase 22 D10).
    icons: await resolveDrawingIcons(tx, user.organizationId, uploadedIconIds(content)),
  };
}
