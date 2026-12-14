import { and, desc, eq, inArray, isNull, ne, sql, type SQL } from "drizzle-orm";

import {
  files,
  fileVersions,
  labels,
  pageLabels,
  pages,
  pageVersions,
  spaces,
  storedObjects,
  users,
} from "@/db/schema";
import type { Transaction } from "@/infrastructure/transactions/with-transaction";
import type { IconView } from "@/modules/drawing-icons/icon-tree";
import type { FileView } from "@/modules/files/file-views";
import type { Player } from "@/modules/organization/embed-rules";
import { readableVersions } from "@/modules/permissions/file-access";
import { getPagePermissions, pageAccess, type PagePermission } from "@/modules/permissions/page-access";

import { MACRO_TYPES } from "./content-options";
import { readContent, visitContent, type Macro, type PageContent } from "./content";
import { pagePath } from "./page-path";
import { resolveContentReferences } from "./references";
import { utcToday, verificationState, type VerificationState } from "./verification-rules";

// Macro results, worked out for one reader each time a page is read and never stored (11.4, D3).
// Every list goes through the page engine (pageAccess, getPagePermissions) or the file rule.

const MAX_CHILD_PAGES = 200;
const MAX_LISTED_FILES = 100;

export type ChildPage = {
  id: string;
  title: string;
  path: string;
  verification: VerificationState | null;
  children: ChildPage[];
};
export type ListedPage = {
  id: string;
  title: string;
  verification: VerificationState | null;
  path: string;
  spaceName: string;
  publishedAt: Date;
  publishedBy: string;
};
export type MacroFile = { fileId: string; number: number; name: string; size: number; uploadedAt: Date };

/** What an included page shows: its content and what that refers to, for the same reader. */
export type Included = {
  id: string;
  title: string;
  path: string;
  content: PageContent;
  links: Record<string, string>;
  people: Record<string, string>;
  embeds: Record<string, Player>;
  files: Record<string, FileView>;
  icons: Record<string, IconView>;
  macros: MacroResult[];
};

export type MacroResult =
  | { type: "tableOfContents" }
  | { type: "childPages"; pages: ChildPage[] }
  /** "none": no page chosen. "missing": missing, hidden, trashed or never published, alike (D7). */
  | { type: "includePage"; state: "none" | "missing" | "self" }
  | { type: "includePage"; state: "link"; pageId: string; title: string; path: string }
  | { type: "includePage"; state: "shown"; page: Included }
  | { type: "labelPages"; pages: ListedPage[] }
  | { type: "recentPages"; pages: ListedPage[] }
  | { type: "fileList"; files: MacroFile[] };

const isMacro = (node: { type: string }): node is Macro =>
  (MACRO_TYPES as readonly string[]).includes(node.type);

/** The macros in content, in the order they are drawn. */
export function macrosOf(content: PageContent): Macro[] {
  const found: Macro[] = [];
  visitContent(content, (node) => {
    if (isMacro(node)) found.push(node);
  });
  return found;
}

type Reader = { id: string; organizationId: string };
type Host = { id: string; spaceId: string };

/**
 * What one reader may view, worked out once through the page engine for all the macros on a page
 * and the pages it includes (D12). Each list then filters by it.
 */
class Viewing {
  private readonly found = new Map<string, Promise<SQL>>();
  readonly results = new Map<string, Promise<MacroResult>>();

  constructor(
    private readonly tx: Transaction,
    readonly user: Reader,
  ) {}

  /** A filter: the page is one the reader can view, in this space or in any. */
  viewable(column: SQL | typeof pages.id, spaceId?: string): Promise<SQL> {
    const key = spaceId ?? "";
    let ids = this.found.get(key);
    if (!ids) {
      ids = this.tx
        .execute<{ ids: string }>(
          sql`select coalesce(array_agg(a.page_id)::text, '{}') as ids from ${pageAccess(this.user.id, spaceId)} a where a.permission = 'page.view'`,
        )
        .then(([row]) => sql`${row.ids}::uuid[]`);
      this.found.set(key, ids);
    }
    // A subquery, so PostgreSQL hashes the list instead of searching it for every row.
    return ids.then((list) => sql`${column} in (select unnest(${list}))`);
  }
}

/** Results for each macro in content, in order. Inside an included page, includes become links. */
export async function resolveMacros(
  tx: Transaction,
  user: Reader,
  page: Host,
  content: PageContent,
  options: { nested?: boolean; viewing?: Viewing } = {},
): Promise<MacroResult[]> {
  const viewing = options.viewing ?? new Viewing(tx, user);
  const results: MacroResult[] = [];
  for (const macro of macrosOf(content)) {
    // The same macro on the same page shows the same, so it is worked out once.
    const key = `${page.id}:${JSON.stringify(macro)}`;
    let result = viewing.results.get(key);
    if (!result) {
      result = resolveMacro(tx, viewing, page, macro, options.nested ?? false);
      viewing.results.set(key, result);
    }
    results.push(await result);
  }
  return results;
}

async function resolveMacro(
  tx: Transaction,
  viewing: Viewing,
  page: Host,
  macro: Macro,
  nested: boolean,
): Promise<MacroResult> {
  switch (macro.type) {
    case "tableOfContents":
      // Drawn from the page's own headings.
      return { type: "tableOfContents" };
    case "childPages":
      return { type: "childPages", pages: await childPages(tx, viewing, page, macro.attrs.depth) };
    case "includePage":
      return includePage(tx, viewing, page, macro.attrs.pageId, nested);
    case "labelPages":
      return {
        type: "labelPages",
        pages:
          macro.attrs.labels.length === 0
            ? []
            : await listPages(tx, viewing, page, macro.attrs, macro.attrs.labels),
      };
    case "recentPages":
      return { type: "recentPages", pages: await listPages(tx, viewing, page, macro.attrs) };
    case "fileList":
      return { type: "fileList", files: await fileList(tx, page.id) };
  }
}

/** Published child pages the reader can view, in tree order. A hidden page hides its own (D6). */
async function childPages(tx: Transaction, viewing: Viewing, page: Host, depth: number) {
  const [shownFirst, shownBelow] = [
    await viewing.viewable(sql`p.id`, page.spaceId),
    await viewing.viewable(sql`c.id`, page.spaceId),
  ];
  const rows = await tx.execute<{
    id: string;
    parent_id: string;
    title: string;
    slug: string;
    space_id: string;
    verification_status: "verified" | "outdated" | null;
    valid_until: string | null;
  }>(sql`
    with recursive
      tree as (
        select p.id, p.parent_id, p.title, p.slug, p.space_id, p.position, 1 as depth
        from pages p
        where p.parent_id = ${page.id} and p.current_version is not null and ${shownFirst}
        union all
        select c.id, c.parent_id, c.title, c.slug, c.space_id, c.position, t.depth + 1
        from pages c
        join tree t on c.parent_id = t.id
        where t.depth < ${depth} and c.current_version is not null and ${shownBelow}
      )
    select t.id, t.parent_id, t.title, t.slug, t.space_id, p.verification_status, p.valid_until::text as valid_until
    from tree t join pages p on p.id = t.id
    order by t.depth, t.position, t.id
    limit ${MAX_CHILD_PAGES}
  `);
  const byId = new Map<string, ChildPage>();
  const top: ChildPage[] = [];
  const today = utcToday();
  for (const row of rows) {
    const child: ChildPage = {
      id: row.id,
      title: row.title,
      path: pagePath({ spaceId: row.space_id, slug: row.slug }),
      verification: verificationState(
        { verificationStatus: row.verification_status, validUntil: row.valid_until },
        today,
      ),
      children: [],
    };
    byId.set(row.id, child);
    if (row.parent_id === page.id) top.push(child);
    else byId.get(row.parent_id)?.children.push(child);
  }
  return top;
}

/** Only what readers of a published page see: no draft-only files, no inline threads. */
const READER: Set<PagePermission> = new Set(["page.view"]);

async function includePage(
  tx: Transaction,
  viewing: Viewing,
  host: Host,
  pageId: string | undefined,
  nested: boolean,
): Promise<MacroResult> {
  if (!pageId) return { type: "includePage", state: "none" };
  if (pageId === host.id) return { type: "includePage", state: "self" };
  const { user } = viewing;
  // Checked in the page's own space, which is quicker than all of them.
  if (!(await getPagePermissions(tx, user.id, pageId)).has("page.view")) {
    return { type: "includePage", state: "missing" };
  }
  const [found] = await tx
    .select({
      id: pages.id,
      spaceId: pages.spaceId,
      slug: pages.slug,
      title: pages.title,
      content: pageVersions.content,
      schemaVersion: pageVersions.schemaVersion,
    })
    .from(pages)
    .innerJoin(
      pageVersions,
      and(eq(pageVersions.pageId, pages.id), eq(pageVersions.number, pages.currentVersion)),
    )
    .where(
      and(
        eq(pages.id, pageId),
        eq(pages.organizationId, user.organizationId),
        isNull(pages.trashedAt),
      ),
    );
  if (!found) return { type: "includePage", state: "missing" };
  const path = pagePath(found);
  if (nested) return { type: "includePage", state: "link", pageId: found.id, title: found.title, path };

  const content = readContent(found.content, found.schemaVersion);
  const included = { id: found.id, spaceId: found.spaceId };
  return {
    type: "includePage",
    state: "shown",
    page: {
      id: found.id,
      title: found.title,
      path,
      content,
      ...(await resolveContentReferences(tx, user, { id: found.id, permissions: READER }, content)),
      macros: await resolveMacros(tx, user, included, content, { nested: true, viewing }),
    },
  };
}

/** The name readers know a space by. A personal space has its owner's. */
const spaceName = sql<string>`coalesce(${spaces.name}, (select ${users.name} from ${users} where ${users.id} = ${spaces.ownerUserId}) || ' (personal space)')`;

/** Published pages the reader can view, most recently published first (D8, D9). */
async function listPages(
  tx: Transaction,
  viewing: Viewing,
  host: Host,
  settings: { scope: "space" | "all"; limit: number },
  withLabels?: string[],
): Promise<ListedPage[]> {
  const { user } = viewing;
  const viewable = await viewing.viewable(pages.id, settings.scope === "space" ? host.spaceId : undefined);
  const publisher = sql<string>`(select ${users.name} from ${users} where ${users.id} = ${pageVersions.publishedByUserId})`;
  const labelled =
    withLabels &&
    inArray(
      pages.id,
      tx
        .select({ id: pageLabels.pageId })
        .from(pageLabels)
        .innerJoin(labels, eq(labels.id, pageLabels.labelId))
        .where(and(eq(labels.organizationId, user.organizationId), inArray(labels.name, withLabels)))
        .groupBy(pageLabels.pageId)
        .having(sql`count(*) = ${withLabels.length}`),
    );
  const rows = await tx
    .select({
      id: pages.id,
      title: pages.title,
      slug: pages.slug,
      spaceId: pages.spaceId,
      spaceName,
      publishedAt: pageVersions.createdAt,
      publishedBy: publisher,
      verificationStatus: pages.verificationStatus,
      validUntil: pages.validUntil,
    })
    .from(pages)
    .innerJoin(spaces, eq(spaces.id, pages.spaceId))
    .innerJoin(
      pageVersions,
      and(eq(pageVersions.pageId, pages.id), eq(pageVersions.number, pages.currentVersion)),
    )
    .where(
      and(
        eq(pages.organizationId, user.organizationId),
        isNull(pages.trashedAt),
        ne(pages.id, host.id),
        settings.scope === "space" ? eq(pages.spaceId, host.spaceId) : eq(spaces.status, "active"),
        labelled,
        viewable,
      ),
    )
    .orderBy(desc(pageVersions.createdAt), desc(pages.id))
    .limit(settings.limit);
  const today = utcToday();
  return rows.map(({ slug, spaceId, verificationStatus, validUntil, ...row }) => ({
    ...row,
    verification: verificationState({ verificationStatus, validUntil }, today),
    path: pagePath({ spaceId, slug }),
  }));
}

/**
 * The page's files that readers of its published version may see, newest first (D10). The reader
 * can view the page, so the file rule's other condition holds.
 */
async function fileList(tx: Transaction, pageId: string): Promise<MacroFile[]> {
  const rows = await tx
    .selectDistinctOn([files.id], {
      fileId: files.id,
      number: fileVersions.number,
      name: files.name,
      size: storedObjects.size,
      uploadedAt: fileVersions.createdAt,
    })
    .from(files)
    .innerJoin(fileVersions, eq(fileVersions.fileId, files.id))
    .innerJoin(storedObjects, eq(storedObjects.id, fileVersions.storedObjectId))
    .where(
      and(eq(files.pageId, pageId), isNull(files.trashedAt), readableVersions(READER)),
    )
    .orderBy(files.id, desc(fileVersions.number));
  return rows
    .map((row) => ({ ...row, size: row.size ?? 0 }))
    .sort((a, b) => b.uploadedAt.getTime() - a.uploadedAt.getTime() || a.name.localeCompare(b.name))
    .slice(0, MAX_LISTED_FILES);
}
