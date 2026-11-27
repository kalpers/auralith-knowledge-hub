import { eq, sql } from "drizzle-orm";

import { pages, pageVersions } from "@/db/schema";
import type { Transaction } from "@/infrastructure/transactions/with-transaction";
import { recordMarks } from "@/modules/comments/page-changes";
import { autoWatch } from "@/modules/notifications/auto-watch";
import { announceVersion } from "@/modules/notifications/notification-events";
import type { PageRow } from "@/modules/permissions/page-access";
import { refreshPageEntry } from "@/modules/search/entries";
import { recordOpened } from "@/modules/search/personal-lists";

import type { PageContent } from "./content";
import { refreshPageTasks } from "./tasks";

/** Makes the page's next version, shows it to readers and tells its watchers after commit. The page is authorized and locked. */
export async function addVersion(
  tx: Transaction,
  page: PageRow,
  version: {
    title: string;
    slug: string;
    content: PageContent;
    schemaVersion: number;
    publishedByUserId: string;
    contributorUserIds: string[];
    note: string | null;
    restoredFrom?: number;
  },
): Promise<{ id: string; number: number }> {
  const { slug, ...values } = version;
  const number = (page.currentVersion ?? 0) + 1;
  const [{ id }] = await tx
    .insert(pageVersions)
    .values({ organizationId: page.organizationId, pageId: page.id, number, ...values })
    .returning({ id: pageVersions.id });
  await tx
    .update(pages)
    .set({
      title: values.title,
      slug,
      currentVersion: number,
      version: sql`${pages.version} + 1`,
    })
    .where(eq(pages.id, page.id));
  await recordMarks(tx, page.id, number, values.content);
  await refreshPageEntry(tx, page.id);
  await refreshPageTasks(tx, page.id);
  await recordOpened(tx, { id: values.publishedByUserId, organizationId: page.organizationId }, { pageId: page.id });
  await autoWatch(tx, page, values.contributorUserIds);
  await announceVersion(tx, page, number);
  return { id, number };
}
