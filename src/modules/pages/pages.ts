import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";

import type { Database } from "@/db";
import { pageDrafts, pages, pageSlugs, pageVersions, users } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import { runIdempotent } from "@/infrastructure/idempotency/run-idempotent";
import { withTransaction, type Transaction } from "@/infrastructure/transactions/with-transaction";
import { liveDocumentName } from "@/modules/collaboration/live-protocol";
import { withoutCommentMarks } from "@/modules/comments/anchors";
import { fileKey } from "@/modules/files/file-views";
import { copyFiles, maxFileMegabytes, publishFiles } from "@/modules/files/page-files";
import { embedSiteNames, resolveEmbeds } from "@/modules/organization/embed-sites";
import { autoWatch } from "@/modules/notifications/auto-watch";
import { requireUser, type Actor } from "@/modules/permissions/authorize";
import {
  lockSpaceOfPage,
  lockSpaces,
  pageFilter,
  pageFilterIn,
  requirePagePermission,
  requirePlacement,
  type PagePermission,
  type PageRow,
} from "@/modules/permissions/page-access";
import { requireSpacePermission } from "@/modules/permissions/space-access";
import { copyLabels } from "@/modules/search/labels";
import { templateContentFor, type TemplateChoice } from "@/modules/templates/templates";

import { addVersion } from "./add-version";
import {
  embedUrls,
  EMPTY_CONTENT,
  fileReferences,
  readContent,
  SCHEMA_VERSION,
  withFiles,
  withoutEmbeds,
  withTaskIds,
  type PageContent,
} from "./content";
import { auditPage } from "./page-audit";
import { resolveMacros, type MacroResult } from "./macros";
import { pagePath } from "./page-path";
import { resolveContentReferences, resolveLinks } from "./references";
import { keepViewSets, loadViewSets, type RestrictionSet } from "./restriction-sets";
import { assertSlugFree, keepOldSlug, slugify, takeSlug, titleInput } from "./titles";
import { ancestorIds, buildTree, nextPosition, placePage, type TreeNode } from "./tree";
import { loadVerification } from "./verification";

const MAX_COPIED_PAGES = 500;

/** A page's place under a parent needs edit there, or in the space at the top level. */
const requireParent = requirePlacement;

export async function createPage(
  database: Database,
  actor: Actor | null,
  input: { spaceId: string; parentId: string | null; title: string; template?: TemplateChoice },
): Promise<{ id: string; slug: string }> {
  return withTransaction(database, async (tx) => {
    const user = await requireParent(tx, actor, input.spaceId, input.parentId);
    // A copy of the template, which changing the template later won't touch (11.3, D19).
    let content = EMPTY_CONTENT;
    if (input.template) {
      const chosen = await templateContentFor(tx, actor, input.spaceId, input.template);
      const urls = embedUrls(chosen);
      const allowed = await resolveEmbeds(tx, user.organizationId, urls);
      const refused = new Set(urls.filter((url) => !allowed[url]));
      content = withTaskIds(withoutEmbeds(chosen, refused), { all: true });
    }
    const slug = slugify(input.title);
    await assertSlugFree(tx, input.spaceId, slug);
    await takeSlug(tx, input.spaceId, slug);
    const [page] = await tx
      .insert(pages)
      .values({
        organizationId: user.organizationId,
        spaceId: input.spaceId,
        parentId: input.parentId,
        position: await nextPosition(tx, input.spaceId, input.parentId),
        title: input.title,
        slug,
        ownerUserId: user.id,
      })
      .returning();
    await tx.insert(pageDrafts).values({
      organizationId: user.organizationId,
      pageId: page.id,
      title: input.title,
      content,
      schemaVersion: SCHEMA_VERSION,
      editorUserIds: [user.id],
    });
    await autoWatch(tx, page, [user.id]);
    await auditPage(
      tx,
      actor!,
      page,
      "pages.created",
      input.template?.kind === "template"
        ? { templateId: input.template.id }
        : input.template
          ? { starter: input.template.key }
          : {},
    );
    return { id: page.id, slug };
  });
}

/**
 * Makes an imported page under a parent already authorized and in the space (Phase 15 D12), with
 * its draft as the content. The caller has locked the space and checked the title is free.
 */
export async function insertImportedPage(
  tx: Transaction,
  actor: Actor,
  input: { id: string; organizationId: string; spaceId: string; parentId: string | null; title: string; content: PageContent },
): Promise<PageRow> {
  const slug = slugify(input.title);
  await takeSlug(tx, input.spaceId, slug);
  const [page] = await tx
    .insert(pages)
    .values({
      id: input.id,
      organizationId: input.organizationId,
      spaceId: input.spaceId,
      parentId: input.parentId,
      position: await nextPosition(tx, input.spaceId, input.parentId),
      title: input.title,
      slug,
      ownerUserId: actor.userId,
    })
    .returning();
  await tx.insert(pageDrafts).values({
    organizationId: input.organizationId,
    pageId: page.id,
    title: input.title,
    content: withTaskIds(input.content, { all: true }),
    schemaVersion: SCHEMA_VERSION,
    editorUserIds: [actor.userId],
  });
  await autoWatch(tx, page, [actor.userId]);
  await auditPage(tx, actor, page, "pages.created", {});
  return page;
}

/** Every page in a space that the actor can view. */
export async function getTree(
  database: Database,
  actor: Actor | null,
  spaceId: string,
): Promise<TreeNode[]> {
  return withTransaction(database, async (tx) => {
    const { user } = await requireSpacePermission(tx, actor, spaceId, "space.view");
    return loadTree(tx, user.id, spaceId);
  });
}

async function loadTree(tx: Transaction, userId: string, spaceId: string): Promise<TreeNode[]> {
  const inSpace = and(eq(pages.spaceId, spaceId), isNull(pages.trashedAt));
  const all = await tx
    .select({ id: pages.id, parentId: pages.parentId })
    .from(pages)
    .where(inSpace);
  const visible = await tx
    .select({
      id: pages.id,
      title: pages.title,
      slug: pages.slug,
      published: sql<boolean>`${pages.currentVersion} is not null`,
    })
    .from(pages)
    .where(and(inSpace, pageFilter(userId, "page.view", spaceId)))
    .orderBy(asc(pages.position), asc(pages.id));
  return buildTree(all, visible);
}

export { resolveLinks };

/** Titles of pages the user can view, as the include page macro's settings show them (D4). */
export async function getPageTitles(
  database: Database,
  actor: Actor | null,
  pageIds: string[],
): Promise<{ id: string; title: string; path: string }[]> {
  return withTransaction(database, async (tx) => {
    const user = await requireUser(tx, actor);
    if (pageIds.length === 0) return [];
    const rows = await tx
      .select({ id: pages.id, title: pages.title, slug: pages.slug, spaceId: pages.spaceId })
      .from(pages)
      .where(
        and(
          inArray(pages.id, pageIds),
          eq(pages.organizationId, user.organizationId),
          pageFilter(user.id, "page.view"),
        ),
      );
    return rows.map((row) => ({ id: row.id, title: row.title, path: pagePath(row) }));
  });
}

/**
 * What content refers to, and its macros' results, as far as the user may see them. Comparing
 * versions shows macros by their settings, so it leaves results out (D11).
 */
export async function resolveReferences(
  tx: Transaction,
  user: { id: string; organizationId: string },
  page: { id: string; spaceId: string; permissions: Set<PagePermission> },
  content: PageContent | undefined,
  options: { macros?: boolean } = {},
): Promise<ContentReferences> {
  if (!content) return { links: {}, people: {}, embeds: {}, files: {}, icons: {} };
  return {
    ...(await resolveContentReferences(tx, user, page, content)),
    ...(options.macros !== false && { macros: await resolveMacros(tx, user, page, content) }),
  };
}

export type ContentReferences = Awaited<ReturnType<typeof resolveContentReferences>> & {
  macros?: MacroResult[];
};

/** Finds a page by its slug or an old one, without saying whether the actor may view it. */
async function findBySlug(
  tx: Transaction,
  spaceId: string,
  slug: string,
): Promise<{ id: string; current: boolean } | undefined> {
  const normal = slug.normalize("NFC");
  const [page] = await tx
    .select({ id: pages.id })
    .from(pages)
    .where(and(eq(pages.spaceId, spaceId), eq(pages.slug, normal), isNull(pages.trashedAt)));
  if (page) return { id: page.id, current: true };
  const [old] = await tx
    .select({ id: pageSlugs.pageId })
    .from(pageSlugs)
    .where(and(eq(pageSlugs.spaceId, spaceId), eq(pageSlugs.slug, normal)));
  return old && { id: old.id, current: false };
}

export async function findPageId(
  tx: Transaction,
  spaceId: string,
  slug: string,
): Promise<string | undefined> {
  return (await findBySlug(tx, spaceId, slug))?.id;
}

/** The published page, or a redirect when the slug is an old one. */
export async function getPage(
  database: Database,
  actor: Actor | null,
  input: { spaceId: string; slug: string },
) {
  return withTransaction(database, async (tx) => {
    const user = await requireUser(tx, actor);
    const found = await findBySlug(tx, input.spaceId, input.slug);
    if (!found) throw new AppError("not_found");
    const { page, permissions } = await requirePagePermission(tx, actor, found.id, "page.view");
    if (!found.current) return { redirectTo: pagePath(page) };

    const mayEdit = permissions.has("page.edit");
    const [version] = await tx
      .select({ version: pageVersions, publishedBy: users.name })
      .from(pageVersions)
      .innerJoin(users, eq(users.id, pageVersions.publishedByUserId))
      .where(
        and(eq(pageVersions.pageId, page.id), eq(pageVersions.number, page.currentVersion ?? 0)),
      );
    const content = version
      ? readContent(version.version.content, version.version.schemaVersion)
      : undefined;
    const [draft] = mayEdit
      ? await tx
          .select({ editorUserIds: pageDrafts.editorUserIds })
          .from(pageDrafts)
          .where(eq(pageDrafts.pageId, page.id))
      : [];

    const ancestors = await ancestorIds(tx, page.id);
    const related = [...ancestors, ...(page.copiedFromPageId ? [page.copiedFromPageId] : [])];
    // Access is worked out only in the spaces these pages are in, not in every space (Phase 18 D11).
    const relatedSpaces =
      related.length === 0
        ? []
        : [
            ...new Set(
              (await tx.select({ spaceId: pages.spaceId }).from(pages).where(inArray(pages.id, related))).map(
                (row) => row.spaceId,
              ),
            ),
          ];
    const visible =
      related.length === 0
        ? []
        : await tx
            .select({
              id: pages.id,
              title: pages.title,
              slug: pages.slug,
              spaceId: pages.spaceId,
            })
            .from(pages)
            .where(and(inArray(pages.id, related), pageFilterIn(user.id, "page.view", relatedSpaces)));
    const byId = new Map(visible.map((row) => [row.id, { title: row.title, path: pagePath(row) }]));
    const tree = await loadTree(tx, user.id, page.spaceId);
    const find = (nodes: TreeNode[]): TreeNode | undefined => {
      for (const node of nodes) {
        const match = node.id === page.id ? node : find(node.children);
        if (match) return match;
      }
      return undefined;
    };

    return {
      page: {
        id: page.id,
        spaceId: page.spaceId,
        title: page.title,
        slug: page.slug,
        version: page.version,
        published: Boolean(version),
        publishedAt: version?.version.createdAt,
        publishedBy: version?.publishedBy,
        isOwner: page.ownerUserId === user.id,
        ownerUserId: page.ownerUserId,
        owner: (await tx.select({ name: users.name }).from(users).where(eq(users.id, page.ownerUserId)))[0].name,
        hasUnpublishedChanges: (draft?.editorUserIds.length ?? 0) > 0,
      },
      verification: await loadVerification(tx, page),
      permissions: [...permissions],
      content,
      ...(await resolveReferences(tx, user, { ...page, permissions }, content)),
      breadcrumbs: [...ancestors]
        .reverse()
        .map((id) => byId.get(id))
        .filter((item) => item !== undefined),
      children: find(tree)?.children ?? [],
      tree,
      copiedFrom: page.copiedFromPageId ? byId.get(page.copiedFromPageId) : undefined,
    };
  });
}

export async function getDraft(
  database: Database,
  actor: Actor | null,
  input: { spaceId: string; slug: string },
) {
  return withTransaction(database, async (tx) => {
    await requireUser(tx, actor);
    const found = await findBySlug(tx, input.spaceId, input.slug);
    if (!found) throw new AppError("not_found");
    const { user, page } = await requirePagePermission(tx, actor, found.id, "page.edit");
    const [draft] = await tx.select().from(pageDrafts).where(eq(pageDrafts.pageId, page.id));
    return {
      pageId: page.id,
      path: pagePath(page),
      title: draft.title,
      documentName: liveDocumentName(page.id, draft.generation),
      published: page.currentVersion !== null,
      embedSites: await embedSiteNames(tx, user.organizationId),
      maxFileMegabytes: await maxFileMegabytes(tx, user.organizationId),
      // For choosing pages to link to.
      tree: await loadTree(tx, user.id, page.spaceId),
    };
  });
}

/** Publishes the stored draft as a new version, with its title. Later edits stay in the draft. */
export async function publishPage(
  database: Database,
  actor: Actor | null,
  input: { pageId: string; note: string | null; key: string },
): Promise<{ slug: string }> {
  return withTransaction(database, async (tx) => {
    const { user } = await requirePagePermission(tx, actor, input.pageId, "page.edit", {
      lock: "space",
    });
    await runIdempotent(tx, {
      organizationId: user.organizationId,
      actorUserId: user.id,
      operation: "pages.publish",
      key: input.key,
      input: { pageId: input.pageId, note: input.note },
      authorize: async () => {
        await requirePagePermission(tx, actor, input.pageId, "page.edit", { lock: "page" });
      },
      execute: async () => ({ versionId: await publishDraft(tx, actor!, input) }),
    });
    const [page] = await tx
      .select({ slug: pages.slug })
      .from(pages)
      .where(eq(pages.id, input.pageId));
    return page;
  });
}

/**
 * Publishes a page just copied into a new space (Phase 14 D22). Embeds from sites no longer allowed
 * are left out of the draft and the version, as making a page from a template does. The copy is
 * the caller's own, made in this transaction.
 */
export async function publishCopy(
  tx: Transaction,
  actor: Actor,
  input: { pageId: string; note: string },
): Promise<void> {
  await publishDraft(tx, actor, input, { dropRefusedEmbeds: true });
}

async function publishDraft(
  tx: Transaction,
  actor: Actor,
  input: { pageId: string; note: string | null },
  options: { dropRefusedEmbeds?: boolean } = {},
): Promise<string> {
  const [page] = await tx.select().from(pages).where(eq(pages.id, input.pageId));
  const [draft] = await tx.select().from(pageDrafts).where(eq(pageDrafts.pageId, page.id));
  if (draft.editorUserIds.length === 0) throw new AppError("conflict");
  // The live document isn't valid.
  if (draft.content === null) throw new AppError("validation_failed");
  // Checked again, so nothing is published that the schema no longer allows.
  let content = withTaskIds(readContent(draft.content, draft.schemaVersion));
  const urls = embedUrls(content);
  const allowed = await resolveEmbeds(tx, page.organizationId, urls);
  const refused = new Set(urls.filter((url) => !allowed[url]));
  if (refused.size > 0 && !options.dropRefusedEmbeds) throw new AppError("validation_failed");
  if (refused.size > 0) {
    content = withoutEmbeds(content, refused);
    await tx.update(pageDrafts).set({ content }).where(eq(pageDrafts.id, draft.id));
  }
  await publishFiles(tx, page.id, fileReferences(content));
  const title = titleInput.parse(draft.title);
  const slug = slugify(title);
  if (slug !== page.slug) {
    await assertSlugFree(tx, page.spaceId, slug, page.id);
    // An address no reader ever saw needs no redirect.
    if (page.currentVersion !== null) await keepOldSlug(tx, page);
    await takeSlug(tx, page.spaceId, slug);
  }

  const version = await addVersion(tx, page, {
    title,
    slug,
    content,
    schemaVersion: draft.schemaVersion,
    publishedByUserId: actor.userId,
    contributorUserIds: draft.editorUserIds,
    note: input.note,
  });
  await tx
    .update(pageDrafts)
    .set({ editorUserIds: [], version: sql`${pageDrafts.version} + 1` })
    .where(eq(pageDrafts.id, draft.id));
  await auditPage(tx, actor, page, "pages.published", { number: version.number });
  return version.id;
}

/** The move would let more people view the page, so the mover must confirm it. */
export class MoveNeedsConfirmationError extends AppError {
  constructor() {
    super("conflict");
  }
}

/**
 * Moves a page and everything below it within its space. Leaving a restricted parent can widen
 * access, so that needs edit on the old parent and a confirmation.
 */
export async function movePage(
  database: Database,
  actor: Actor | null,
  input: {
    pageId: string;
    parentId: string | null;
    beforePageId: string | null;
    confirmed: boolean;
    key: string;
  },
): Promise<void> {
  await withTransaction(database, async (tx) => {
    await lockSpaceOfPage(tx, input.pageId);
    const authorize = async () => {
      const { user, page } = await requirePagePermission(tx, actor, input.pageId, "page.edit", {
        lock: "page",
      });
      await requireParent(tx, actor, page.spaceId, input.parentId);
      if (input.beforePageId) {
        await requirePagePermission(tx, actor, input.beforePageId, "page.view");
      }
      return { user, page };
    };
    const { user } = await authorize();
    await runIdempotent(tx, {
      organizationId: user.organizationId,
      actorUserId: user.id,
      operation: "pages.move",
      key: input.key,
      input: {
        pageId: input.pageId,
        parentId: input.parentId,
        beforePageId: input.beforePageId,
        confirmed: input.confirmed,
      },
      authorize: async () => void (await authorize()),
      execute: async () => {
        const { page } = await authorize();
        const newAncestors = input.parentId
          ? [input.parentId, ...(await ancestorIds(tx, input.parentId))]
          : [];
        if (newAncestors.includes(page.id)) throw new AppError("validation_failed");

        const left = (await ancestorIds(tx, page.id)).filter((id) => !newAncestors.includes(id));
        if ((await loadViewSets(tx, left)).length > 0) {
          if (page.parentId) await requirePagePermission(tx, actor, page.parentId, "page.edit");
          if (!input.confirmed) throw new MoveNeedsConfirmationError();
        }
        await placePage(tx, page, input.parentId, input.beforePageId);
        await auditPage(tx, actor!, page, "pages.moved", {
          fromParentId: page.parentId,
          toParentId: input.parentId,
        });
        return { pageId: page.id };
      },
    });
  });
}

async function slugTaken(tx: Transaction, spaceId: string, slug: string): Promise<boolean> {
  const [taken] = await tx
    .select({ id: pages.id })
    .from(pages)
    .where(and(eq(pages.spaceId, spaceId), eq(pages.slug, slug), isNull(pages.trashedAt)));
  return Boolean(taken);
}

/**
 * The same title in another space when it is free there. Otherwise "Copy of" with a number when
 * needed, short enough to be a title.
 */
async function copyTitle(
  tx: Transaction,
  spaceId: string,
  title: string,
  keepIfFree: boolean,
): Promise<string> {
  if (keepIfFree && !(await slugTaken(tx, spaceId, slugify(title)))) return title;
  const base = title.normalize("NFKC");
  for (let number = 1; number <= 1000; number += 1) {
    const suffix = number === 1 ? "" : ` ${number}`;
    const prefix = "Copy of ";
    // Short enough that a slug never loses the number.
    const room = 60 - prefix.length - suffix.length;
    const candidate = `${prefix}${[...base].slice(0, room).join("").trim()}${suffix}`;
    if (!(await slugTaken(tx, spaceId, slugify(candidate)))) return candidate;
  }
  throw new AppError("conflict");
}

/**
 * Copies a page, and optionally the pages below it that the copier can view, into its own space or
 * another one they can create in (D15). Copies are unpublished and keep the original's view
 * restrictions (C5).
 */
export async function copyPage(
  database: Database,
  actor: Actor | null,
  input: {
    pageId: string;
    spaceId?: string;
    parentId: string | null;
    withChildren: boolean;
    key: string;
  },
): Promise<{ id: string; path: string }> {
  return withTransaction(database, async (tx) => {
    const [found] = await tx
      .select({ spaceId: pages.spaceId })
      .from(pages)
      .where(eq(pages.id, input.pageId));
    await lockSpaces(tx, [found?.spaceId, input.spaceId].filter((id) => id !== undefined));
    const authorize = async () => {
      const { page } = await requirePagePermission(tx, actor, input.pageId, "page.view");
      const user = await requireParent(tx, actor, input.spaceId ?? page.spaceId, input.parentId);
      return { user, page };
    };
    const { user, page } = await authorize();
    const targetSpaceId = input.spaceId ?? page.spaceId;
    const { id } = await runIdempotent(tx, {
      organizationId: user.organizationId,
      actorUserId: user.id,
      operation: "pages.copy",
      key: input.key,
      input: {
        pageId: input.pageId,
        spaceId: targetSpaceId,
        parentId: input.parentId,
        withChildren: input.withChildren,
      },
      authorize: async () => void (await authorize()),
      execute: async () => {
        // Chosen first, so a copy placed below the original isn't copied again.
        const plan = await planCopy(tx, user.id, page, input.withChildren);
        const inherited = await loadViewSets(tx, await ancestorIds(tx, page.id));
        const copies = new Map<string, string>();
        for (const source of plan) {
          const parentId =
            source.id === page.id ? input.parentId : copies.get(source.parentId!)!;
          const copy = await copyOne(tx, actor!, source, targetSpaceId, parentId);
          copies.set(source.id, copy);
          if (source.id === page.id) {
            await autoWatch(tx, { id: copy, organizationId: page.organizationId }, [user.id]);
          }
          const own = await loadViewSets(tx, [source.id]);
          const sets: RestrictionSet[] = source.id === page.id ? [...inherited, ...own] : own;
          await keepViewSets(tx, copy, sets);
        }
        return { id: copies.get(page.id)! };
      },
    });
    const [copy] = await tx.select().from(pages).where(eq(pages.id, id));
    return { id, path: copy ? pagePath(copy) : pagePath(page) };
  });
}

/** Parents before their children. A page the copier can't view is skipped with all below it. */
async function planCopy(
  tx: Transaction,
  userId: string,
  root: PageRow,
  withChildren: boolean,
): Promise<PageRow[]> {
  if (!withChildren) return [root];
  const visible = await tx
    .select()
    .from(pages)
    .where(and(eq(pages.spaceId, root.spaceId), pageFilter(userId, "page.view", root.spaceId)))
    .orderBy(asc(pages.position), asc(pages.id));
  const plan = [root];
  for (let index = 0; index < plan.length; index += 1) {
    plan.push(...visible.filter((page) => page.parentId === plan[index].id));
    if (plan.length > MAX_COPIED_PAGES) throw new AppError("validation_failed");
  }
  return plan;
}

/**
 * Copies one page under a parent that is already in the target space: its content, the files it
 * uses, its labels, and audit. Not its restrictions, which the caller decides. Returns the copy.
 */
export async function copyPageRow(
  tx: Transaction,
  actor: Actor,
  source: PageRow,
  spaceId: string,
  parentId: string | null,
): Promise<string> {
  return copyOne(tx, actor, source, spaceId, parentId);
}

async function copyOne(
  tx: Transaction,
  actor: Actor,
  source: PageRow,
  spaceId: string,
  parentId: string | null,
): Promise<string> {
  const title = await copyTitle(tx, spaceId, source.title, spaceId !== source.spaceId);
  const slug = slugify(title);
  await takeSlug(tx, spaceId, slug);
  const [copy] = await tx
    .insert(pages)
    .values({
      organizationId: source.organizationId,
      spaceId,
      parentId,
      position: await nextPosition(tx, spaceId, parentId),
      title,
      slug,
      ownerUserId: actor.userId,
      copiedFromPageId: source.id,
    })
    .returning();

  // A page that was never published is visible only to people who can edit it, so its draft may
  // be copied.
  const [from] =
    source.currentVersion === null
      ? await tx.select().from(pageDrafts).where(eq(pageDrafts.pageId, source.id))
      : await tx
          .select()
          .from(pageVersions)
          .where(
            and(
              eq(pageVersions.pageId, source.id),
              eq(pageVersions.number, source.currentVersion),
            ),
          )
          .orderBy(desc(pageVersions.number));
  // The live document isn't valid.
  if (from.content === null) throw new AppError("validation_failed");
  const content = readContent(from.content, from.schemaVersion);
  const copied = await copyFiles(
    tx,
    actor,
    { id: source.id, published: source.currentVersion !== null },
    copy,
    fileReferences(content),
  );
  await tx.insert(pageDrafts).values({
    organizationId: source.organizationId,
    pageId: copy.id,
    title,
    // Its tasks are new ones, and its files are its own. Comments stay with the original (D16).
    content: withoutCommentMarks(
      withTaskIds(
        withFiles(content, (reference) => copied.get(fileKey(reference))),
        { all: true },
      ),
    ),
    schemaVersion: from.schemaVersion,
    editorUserIds: [actor.userId],
  });
  // Unpublished, so search finds it once it is published (D20).
  await copyLabels(tx, source.id, copy, actor.userId);
  await auditPage(tx, actor, copy, "pages.copied", { fromPageId: source.id });
  return copy.id;
}

/** Pages the actor may put another page under, for move and copy dialogs. */
export async function listPossibleParents(
  database: Database,
  actor: Actor | null,
  spaceId: string,
): Promise<{ tree: TreeNode[]; mayUseTopLevel: boolean }> {
  return withTransaction(database, async (tx) => {
    const { user, permissions } = await requireSpacePermission(tx, actor, spaceId, "space.view");
    const all = await tx
      .select({ id: pages.id, parentId: pages.parentId })
      .from(pages)
      .where(and(eq(pages.spaceId, spaceId), isNull(pages.trashedAt)));
    const editable = await tx
      .select({
        id: pages.id,
        title: pages.title,
        slug: pages.slug,
        published: sql<boolean>`${pages.currentVersion} is not null`,
      })
      .from(pages)
      .where(
        and(
          eq(pages.spaceId, spaceId),
          isNull(pages.trashedAt),
          pageFilter(user.id, "page.edit", spaceId),
        ),
      )
      .orderBy(asc(pages.position), asc(pages.id));
    return { tree: buildTree(all, editable), mayUseTopLevel: permissions.has("space.edit") };
  });
}
