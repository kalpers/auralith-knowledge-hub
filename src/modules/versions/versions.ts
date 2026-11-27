import { and, desc, eq, inArray, lt } from "drizzle-orm";

import type { Database } from "@/db";
import { pageVersions, removedPageVersions } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import { withTransaction, type Transaction } from "@/infrastructure/transactions/with-transaction";
import { withoutCommentMarks } from "@/modules/comments/anchors";
import { readContent, type PageContent } from "@/modules/pages/content";
import { resolvePeople } from "@/modules/pages/page-people";
import { pagePath } from "@/modules/pages/page-path";
import { utcToday, verificationState } from "@/modules/pages/verification-rules";
import { findPageId, resolveReferences } from "@/modules/pages/pages";
import { requireUser, type Actor } from "@/modules/permissions/authorize";
import { requirePagePermission, type AuthorizedPage } from "@/modules/permissions/page-access";
import { getSpacePermissions } from "@/modules/permissions/space-access";

import { compareContent, type Comparison } from "./compare";
import type { RemovalReason } from "./removal-reasons";

const LISTED = 50;

type Address = { spaceId: string; slug: string };

/** The page at an address, for someone who can view it. */
async function requireHistory(
  tx: Transaction,
  actor: Actor | null,
  { spaceId, slug }: Address,
): Promise<AuthorizedPage> {
  await requireUser(tx, actor);
  const pageId = await findPageId(tx, spaceId, slug);
  if (!pageId) throw new AppError("not_found");
  return requirePagePermission(tx, actor, pageId, "page.view");
}

const describePage = ({ page, permissions }: AuthorizedPage) => ({
  id: page.id,
  spaceId: page.spaceId,
  slug: page.slug,
  title: page.title,
  path: pagePath(page),
  currentVersion: page.currentVersion,
  mayRestore: permissions.has("page.edit"),
  verification: verificationState(page, utcToday()),
});

export type ListedVersion = {
  number: number;
  publishedAt: Date;
  publishedBy: string;
  publishedById: string;
} & (
  | {
      removed: false;
      title: string;
      contributors: string[];
      note: string | null;
      restoredFrom: number | null;
    }
  | {
      removed: true;
      removedAt: Date;
      removedBy: string;
      /** Only for space admins. */
      why?: { reason: RemovalReason; note: string | null };
    }
);

/** A page's versions and what remains of removed ones, newest first. */
export async function listVersions(
  database: Database,
  actor: Actor | null,
  input: Address & { before?: number },
) {
  return withTransaction(database, async (tx) => {
    const authorized = await requireHistory(tx, actor, input);
    const { user, page } = authorized;
    const mayRemove = (await getSpacePermissions(tx, user.id, page.spaceId)).has(
      "space.administer",
    );
    const kept = await tx
      .select({
        number: pageVersions.number,
        title: pageVersions.title,
        note: pageVersions.note,
        restoredFrom: pageVersions.restoredFrom,
        publishedAt: pageVersions.createdAt,
        publishedByUserId: pageVersions.publishedByUserId,
        contributorUserIds: pageVersions.contributorUserIds,
      })
      .from(pageVersions)
      .where(
        and(
          eq(pageVersions.pageId, page.id),
          input.before === undefined ? undefined : lt(pageVersions.number, input.before),
        ),
      )
      .orderBy(desc(pageVersions.number))
      .limit(LISTED + 1);
    const removed = await tx
      .select()
      .from(removedPageVersions)
      .where(
        and(
          eq(removedPageVersions.pageId, page.id),
          input.before === undefined ? undefined : lt(removedPageVersions.number, input.before),
        ),
      )
      .orderBy(desc(removedPageVersions.number))
      .limit(LISTED + 1);
    const names = await resolvePeople(tx, user.organizationId, [
      ...kept.flatMap((row) => [row.publishedByUserId, ...row.contributorUserIds]),
      ...removed.flatMap((row) => [row.publishedByUserId, row.removedByUserId]),
    ]);
    const rows: ListedVersion[] = [
      ...kept.map(({ publishedByUserId, contributorUserIds, ...row }) => ({
        ...row,
        removed: false as const,
        publishedBy: names[publishedByUserId],
        publishedById: publishedByUserId,
        contributors: contributorUserIds.map((id) => names[id]),
      })),
      ...removed.map((row) => ({
        number: row.number,
        removed: true as const,
        publishedAt: row.publishedAt,
        publishedBy: names[row.publishedByUserId],
        publishedById: row.publishedByUserId,
        removedAt: row.removedAt,
        removedBy: names[row.removedByUserId],
        ...(mayRemove && { why: { reason: row.reason, note: row.note } }),
      })),
    ].sort((a, b) => b.number - a.number);
    const versions = rows.slice(0, LISTED);
    return {
      page: describePage(authorized),
      mayRemove,
      versions,
      olderThan: rows.length > LISTED ? versions[LISTED - 1].number : undefined,
    };
  });
}

/** Missing and removed versions are both not found. */
export async function loadVersion(
  tx: Transaction,
  pageId: string,
  number: number,
): Promise<typeof pageVersions.$inferSelect> {
  const [version] = await tx
    .select()
    .from(pageVersions)
    .where(and(eq(pageVersions.pageId, pageId), eq(pageVersions.number, number)));
  if (!version) throw new AppError("not_found");
  return version;
}

/** One version, as the actor may see what it refers to today. */
export async function getVersion(
  database: Database,
  actor: Actor | null,
  input: Address & { number: number },
) {
  return withTransaction(database, async (tx) => {
    const authorized = await requireHistory(tx, actor, input);
    const { user, page, permissions } = authorized;
    const version = await loadVersion(tx, page.id, input.number);
    const [previous] = await tx
      .select({ number: pageVersions.number })
      .from(pageVersions)
      .where(and(eq(pageVersions.pageId, page.id), lt(pageVersions.number, version.number)))
      .orderBy(desc(pageVersions.number))
      .limit(1);
    const names = await resolvePeople(tx, user.organizationId, [
      version.publishedByUserId,
      ...version.contributorUserIds,
    ]);
    const content = readContent(version.content, version.schemaVersion);
    return {
      page: describePage(authorized),
      version: {
        number: version.number,
        title: version.title,
        note: version.note,
        restoredFrom: version.restoredFrom,
        publishedAt: version.createdAt,
        publishedBy: names[version.publishedByUserId],
        contributors: version.contributorUserIds.map((id) => names[id]),
        current: version.number === page.currentVersion,
        previous: previous?.number,
      },
      content,
      references: await resolveReferences(tx, user, { ...page, permissions }, content),
    };
  });
}

/** Two versions and what changed, the lower number first. */
export async function compareVersions(
  database: Database,
  actor: Actor | null,
  input: Address & { numbers: [number, number] },
) {
  const loaded = await withTransaction(database, async (tx) => {
    const authorized = await requireHistory(tx, actor, input);
    const { user, page, permissions } = authorized;
    const [older, newer] = [...input.numbers].sort((a, b) => a - b);
    if (older === newer) throw new AppError("validation_failed");
    const rows = await tx
      .select()
      .from(pageVersions)
      .where(and(eq(pageVersions.pageId, page.id), inArray(pageVersions.number, [older, newer])));
    const read = (number: number) => {
      const row = rows.find((version) => version.number === number);
      if (!row) throw new AppError("not_found");
      const { title, createdAt: publishedAt } = row;
      // Comment marks aren't content.
      const content = withoutCommentMarks(readContent(row.content, row.schemaVersion));
      return { number, title, publishedAt, content };
    };
    const [from, to] = [read(older), read(newer)];
    const both: PageContent = {
      type: "doc",
      content: [...from.content.content, ...to.content.content],
    };
    return {
      page: describePage(authorized),
      from,
      to,
      // Macros are compared by their settings (D11).
      references: await resolveReferences(tx, user, { ...page, permissions }, both, { macros: false }),
    };
  });
  // Not inside the transaction, because it can take a moment.
  const comparison: Comparison = compareContent(loaded.from, loaded.to);
  return { ...loaded, comparison };
}
