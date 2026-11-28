import type { Readable } from "node:stream";

import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";

import { appUrl } from "@/config/runtime";
import type { Database } from "@/db";
import { pages, pageVersions, spaces, users } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import type { FileStorageService } from "@/infrastructure/files/file-storage";
import { logger } from "@/infrastructure/logging/logger";
import { withTransaction, type Transaction } from "@/infrastructure/transactions/with-transaction";
import { readerFileObjects } from "@/modules/files/page-files";
import { fileKey } from "@/modules/files/file-views";
import { fileReferences, linkedPageIds, namedUserIds, readContent, type PageContent } from "@/modules/pages/content";
import { resolveMacros, type MacroResult } from "@/modules/pages/macros";
import { auditPage } from "@/modules/pages/page-audit";
import { pagePath } from "@/modules/pages/page-path";
import { resolvePeople } from "@/modules/pages/page-people";
import { resolveLinks } from "@/modules/pages/references";
import type { Actor, AuthorizedUser } from "@/modules/permissions/authorize";
import { getPagePermissions, pageFilter, requirePagePermission } from "@/modules/permissions/page-access";

import type { ExportedContent, ExportedPage, ExportFile, ExportMacro, ExportPlan } from "./export-model";
import { writeMarkdown } from "./markdown-write";
import { NameSet, relativePath, safeName } from "./names";
import { renderPdf } from "./pdf-render";
import { claimRun } from "./running";
import { DRAWN_KINDS, pdfDefinition, type Paper } from "./pdf-write";
import { writeZip, type ZipEntry } from "./zip";

export const MAX_EXPORT_PAGES = 500;
/** Pictures drawn in one PDF. Beyond it, they show as their names (D7). */
const MAX_PDF_IMAGE_BYTES = 100 * 1024 * 1024;

export const exportInput = z.object({
  pageId: z.uuid(),
  tree: z.boolean(),
  format: z.enum(["markdown", "pdf"]),
  paper: z.enum(["A4", "LETTER"]).default("A4"),
});
export type ExportInput = z.infer<typeof exportInput>;

/** More pages than one export takes (D3). The count is of pages the person may export. */
export class ExportTooLargeError extends AppError {
  constructor(readonly pages: number) {
    super("validation_failed");
  }
}

/** Nothing the person may export has been published (D2). */
export class NothingToExportError extends AppError {
  constructor() {
    super("validation_failed");
  }
}

export type ExportResult = { name: string; contentType: string; body: AsyncIterable<Uint8Array> };

/**
 * A page, or a page and every page below it, as Markdown or PDF (14.1). Only published versions of
 * pages the person may export (D1, D2). Planned in one transaction, which also audits it. Files are
 * read after it ends, as the result is written.
 */
export async function exportPages(
  database: Database,
  storage: FileStorageService,
  actor: Actor | null,
  input: ExportInput,
): Promise<ExportResult> {
  const plan = await withTransaction(database, async (tx) => {
    const { user, page } = await requirePagePermission(tx, actor, input.pageId, "page.export");
    const release = claimRun(user.id);
    try {
      const planned = await planExport(tx, user, page, input.tree);
      const fileCount = new Set(planned.pages.flatMap((item) => filesOf(item).map(fileKey))).size;
      await auditPage(tx, actor!, page, "pages.exported", {
        format: input.format,
        tree: input.tree,
        pages: planned.pages.length,
        files: fileCount,
      });
      return { planned, release };
    } catch (error) {
      release();
      throw error;
    }
  });
  const { planned, release } = plan;
  try {
    const result =
      input.format === "pdf"
        ? await writePdf(storage, planned, input)
        : writeMarkdownExport(storage, planned, input.tree);
    return { ...result, body: releasing(result.body, release) };
  } catch (error) {
    release();
    throw error;
  }
}

async function* releasing(body: AsyncIterable<Uint8Array>, release: () => void): AsyncGenerator<Uint8Array> {
  try {
    yield* body;
  } finally {
    release();
  }
}

/** Every file an exported page shows, including those of pages it includes. */
function filesOf(content: ExportedContent): ExportFile[] {
  return [
    ...Object.values(content.files),
    ...content.macros.flatMap((macro) =>
      macro.type === "includePage" && macro.state === "shown" ? filesOf(macro.page) : [],
    ),
  ];
}

/** The name readers know a space by. A personal space has its owner's. */
const spaceName = sql<string>`coalesce(${spaces.name}, (select ${users.name} from ${users} where ${users.id} = ${spaces.ownerUserId}) || ' (personal space)')`;

export async function planExport(
  tx: Transaction,
  user: AuthorizedUser,
  top: { id: string; spaceId: string },
  tree: boolean,
): Promise<ExportPlan> {
  // The tree below the top page, then what the person may export in it. A page they can't view
  // hides everything below it, so those are never in the list (10.4).
  const inSpace = await tx
    .select({ id: pages.id, parentId: pages.parentId, position: pages.position })
    .from(pages)
    .where(and(eq(pages.spaceId, top.spaceId), isNull(pages.trashedAt)));
  const below = new Map<string | null, typeof inSpace>();
  for (const row of inSpace) {
    const siblings = below.get(row.parentId) ?? [];
    siblings.push(row);
    below.set(row.parentId, siblings);
  }
  const order: string[] = [];
  const walk = (id: string) => {
    order.push(id);
    if (!tree) return;
    const children = (below.get(id) ?? []).sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
    for (const child of children) walk(child.id);
  };
  walk(top.id);

  const exportable = new Set(
    (
      await tx
        .select({ id: pages.id })
        .from(pages)
        .where(and(inArray(pages.id, order), pageFilter(user.id, "page.export", top.spaceId), sql`${pages.currentVersion} is not null`))
    ).map(({ id }) => id),
  );
  const included = order.filter((id) => exportable.has(id));
  if (included.length > MAX_EXPORT_PAGES) throw new ExportTooLargeError(included.length);
  if (included.length === 0) throw new NothingToExportError();

  const parents = new Map(inSpace.map((row) => [row.id, row.parentId]));
  const nearest = (id: string): string | null => {
    for (let at = parents.get(id) ?? null; at; at = parents.get(at) ?? null) {
      if (exportable.has(at) && at !== id) return at;
      if (at === top.id) return null;
    }
    return null;
  };

  const rows = await tx
    .select({
      id: pages.id,
      spaceId: pages.spaceId,
      slug: pages.slug,
      title: pageVersions.title,
      number: pageVersions.number,
      content: pageVersions.content,
      schemaVersion: pageVersions.schemaVersion,
      publishedAt: pageVersions.createdAt,
      publishedBy: users.name,
      spaceName,
    })
    .from(pages)
    .innerJoin(pageVersions, and(eq(pageVersions.pageId, pages.id), eq(pageVersions.number, pages.currentVersion)))
    .innerJoin(users, eq(users.id, pageVersions.publishedByUserId))
    .innerJoin(spaces, eq(spaces.id, pages.spaceId))
    .where(inArray(pages.id, included));
  const byId = new Map(rows.map((row) => [row.id, row]));

  const planned: ExportedPage[] = [];
  for (const id of included) {
    const row = byId.get(id)!;
    const content = await exportedContent(tx, user, { id, spaceId: row.spaceId }, readContent(row.content, row.schemaVersion));
    planned.push({
      ...content,
      id,
      title: row.title,
      path: pagePath(row),
      spaceName: row.spaceName,
      number: row.number,
      publishedAt: row.publishedAt,
      publishedBy: row.publishedBy,
      parentId: tree && id !== top.id ? nearest(id) : null,
    });
  }
  const [me] = await tx.select({ name: users.name }).from(users).where(eq(users.id, user.id));
  return { pages: planned, exportedAt: new Date(), exportedBy: me.name };
}

async function exportedContent(
  tx: Transaction,
  user: AuthorizedUser,
  page: { id: string; spaceId: string },
  content: PageContent,
): Promise<ExportedContent> {
  const files = await readerFileObjects(tx, page.id, fileReferences(content));
  const macros: ExportMacro[] = [];
  for (const result of await resolveMacros(tx, user, page, content)) {
    macros.push(await exportedMacro(tx, user, result));
  }
  return {
    content,
    links: await resolveLinks(tx, user.id, linkedPageIds(content)),
    people: await resolvePeople(tx, user.organizationId, namedUserIds(content)),
    files: Object.fromEntries(files.map((file) => [fileKey(file), file])),
    macros,
  };
}

/** An included page is exported only if the person may export it too (C1). */
async function exportedMacro(tx: Transaction, user: AuthorizedUser, result: MacroResult): Promise<ExportMacro> {
  if (result.type !== "includePage" || result.state !== "shown") return result;
  const { page } = result;
  if (!(await getPagePermissions(tx, user.id, page.id)).has("page.export")) {
    return { type: "includePage", state: "not-exported", pageId: page.id, title: page.title, path: page.path };
  }
  const files = await readerFileObjects(tx, page.id, fileReferences(page.content));
  return {
    type: "includePage",
    state: "shown",
    page: {
      id: page.id,
      title: page.title,
      path: page.path,
      content: page.content,
      links: page.links,
      people: page.people,
      files: Object.fromEntries(files.map((file) => [fileKey(file), file])),
      // One level deep: included pages show their own includes as links.
      macros: page.macros.map((macro) =>
        macro.type === "includePage" && macro.state === "shown"
          ? { type: "includePage", state: "link", pageId: macro.page.id, title: macro.page.title, path: macro.page.path }
          : (macro as ExportMacro),
      ),
    },
  };
}

async function* readStored(storage: FileStorageService, objectKey: string): AsyncGenerator<Uint8Array> {
  let stream: Readable;
  try {
    stream = await storage.read(objectKey);
  } catch (error) {
    logger.error("Reading a file for an export failed", { error });
    throw new AppError("storage_unavailable");
  }
  try {
    for await (const chunk of stream) yield chunk as Uint8Array;
  } finally {
    stream.destroy();
  }
}

async function readAll(storage: FileStorageService, objectKey: string): Promise<Buffer> {
  const parts: Uint8Array[] = [];
  for await (const chunk of readStored(storage, objectKey)) parts.push(chunk);
  return Buffer.concat(parts);
}

const pdfName = (plan: ExportPlan) => safeName(plan.pages[0].title, ".pdf");

async function writePdf(storage: FileStorageService, plan: ExportPlan, input: ExportInput) {
  const exported = new Set(plan.pages.map(({ id }) => id));
  const images: Record<string, Buffer> = {};
  const keys = new Map<string, string>();
  let drawn = 0;
  for (const file of plan.pages.flatMap(filesOf)) {
    const key = fileKey(file);
    if (keys.has(key) || !DRAWN_KINDS.has(file.kind) || drawn + file.size > MAX_PDF_IMAGE_BYTES) continue;
    try {
      const bytes = await readAll(storage, file.objectKey);
      // A damaged picture would stop the whole document, so each is tried on its own first.
      await renderPdf({ content: [{ image: "picture", width: 1 }], images: { picture: bytes } });
      images[`image-${keys.size}`] = bytes;
    } catch {
      // Shown as its name.
      continue;
    }
    keys.set(key, `image-${keys.size}`);
    drawn += file.size;
  }
  const definition = pdfDefinition(plan, {
    paper: input.paper as Paper,
    tree: input.tree,
    images,
    context: {
      page: (id, path) => (exported.has(id) ? `#page-${id}` : path ? appUrl(path) : undefined),
      url: appUrl,
      image: (file) => keys.get(fileKey(file)),
    },
  });
  const buffer = await renderPdf(definition);
  return {
    name: pdfName(plan),
    contentType: "application/pdf",
    body: (async function* () {
      yield new Uint8Array(buffer);
    })(),
  };
}

/** Where each page and file goes in a ZIP (D4). */
export function zipLayout(plan: ExportPlan): { pagePaths: Map<string, string>; filePaths: Map<string, Map<string, string>> } {
  const pagePaths = new Map<string, string>();
  const folders = new Map<string, string>();
  const names = new Map<string, NameSet>();
  const namesIn = (folder: string) => {
    let set = names.get(folder);
    if (!set) names.set(folder, (set = new NameSet(["files"])));
    return set;
  };
  for (const page of plan.pages) {
    const folder = page.parentId ? folders.get(page.parentId)! : "";
    const base = namesIn(folder).take(safeName(page.title));
    pagePaths.set(page.id, `${folder}${base}.md`);
    folders.set(page.id, `${folder}${base}/`);
  }
  // Files beside the page that shows them, once for each folder.
  const filePaths = new Map<string, Map<string, string>>();
  const fileNames = new Map<string, NameSet>();
  const placed = new Map<string, string>();
  for (const page of plan.pages) {
    const folder = pagePaths.get(page.id)!.replace(/[^/]*$/, "");
    const own = new Map<string, string>();
    for (const file of filesOf(page)) {
      const key = `${folder}|${fileKey(file)}`;
      let at = placed.get(key);
      if (!at) {
        let set = fileNames.get(folder);
        if (!set) fileNames.set(folder, (set = new NameSet()));
        at = `${folder}files/${set.take(safeName(file.name))}`;
        placed.set(key, at);
      }
      own.set(fileKey(file), at);
    }
    filePaths.set(page.id, own);
  }
  return { pagePaths, filePaths };
}

function writeMarkdownExport(storage: FileStorageService, plan: ExportPlan, tree: boolean) {
  const { pagePaths, filePaths } = zipLayout(plan);
  const texts = plan.pages.map((page) => {
    const from = pagePaths.get(page.id)!;
    const own = filePaths.get(page.id)!;
    return {
      path: from,
      text: writeMarkdown(page, {
        page: (id, path) => {
          const inside = pagePaths.get(id);
          return inside ? relativePath(from, inside) : path ? appUrl(path) : undefined;
        },
        file: (file) => {
          const at = own.get(fileKey(file));
          return at ? relativePath(from, at) : undefined;
        },
        url: appUrl,
      }),
    };
  });
  const encoder = new TextEncoder();
  const allFiles = new Map<string, ExportFile>();
  for (const page of plan.pages) {
    for (const file of filesOf(page)) {
      const at = filePaths.get(page.id)!.get(fileKey(file))!;
      allFiles.set(at, file);
    }
  }
  if (!tree && allFiles.size === 0) {
    return {
      name: safeName(plan.pages[0].title, ".md"),
      contentType: "text/markdown; charset=utf-8",
      body: (async function* () {
        yield encoder.encode(texts[0].text);
      })(),
    };
  }
  const entries: ZipEntry[] = [
    ...texts.map(({ path, text }) => ({ path, data: encoder.encode(text) })),
    ...[...allFiles].map(([path, file]) => ({ path, data: () => readStored(storage, file.objectKey) })),
  ];
  return { name: safeName(plan.pages[0].title, ".zip"), contentType: "application/zip", body: writeZip(entries) };
}
