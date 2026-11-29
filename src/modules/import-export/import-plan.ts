import { createHash } from "node:crypto";

import { MAX_CONTENT_BYTES, parseContent, type Block, type MediaAttrs, type PageContent } from "@/modules/pages/content";
import { titleInput } from "@/modules/pages/titles";

import { readMarkdownDocument } from "./markdown-read";
import { MAX_UNPACKED_BYTES, isZip, normalPath, readZip, ZipRefusedError } from "./zip";

// Uploaded Markdown files, or the files of a ZIP, as a tree of pages (D11, D15, D16, D20). Pure:
// nothing is stored, and the same files always give the same plan. Each file is read once, with
// stand-in IDs for the pages and files it refers to, which the import replaces.

export const MAX_IMPORT_PAGES = 500;
export const MAX_IMPORT_ENTRIES = 2_000;
/** Reading Markdown takes longer than its length grows, so one import holds at most this much. */
export const MAX_IMPORT_MARKDOWN_BYTES = 20 * 1024 * 1024;

export type ImportProblem = "not-utf8" | "too-large" | "invalid";

export type PlannedPage = {
  /** The .md file's path, or a folder's path with "/" at the end for a folder without one. */
  key: string;
  parentKey: string | null;
  title: string;
  /** The content read, with stand-in IDs. Null for a folder or a file with a problem. */
  blocks: Block[] | null;
  /** A digest of the Markdown, so a repeated import can be told from a changed one. */
  source: string | null;
  problem?: ImportProblem;
  /** Files of the upload this page shows or links to. */
  files: string[];
};

export type ImportPlan = {
  pages: PlannedPage[];
  /** Files that pages use, by path. */
  files: Map<string, Uint8Array>;
  /** Files no page uses, which aren't imported. */
  skipped: string[];
  /** What each stand-in stands for: Markdown files, and files, by their place in these lists. */
  markdownOrder: string[];
  fileOrder: string[];
};

export class ImportRefusedError extends Error {
  constructor(readonly problem: "no-pages" | "too-many-pages" | "too-many-entries" | "too-much-text") {
    super(problem);
    this.name = "ImportRefusedError";
  }
}

const isMarkdown = (path: string) => /\.(md|markdown)$/i.test(path);
const baseName = (path: string) => path.replace(/\/$/, "").split("/").at(-1)!;
const folderOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/") + 1) : "");
const decoder = new TextDecoder("utf-8", { fatal: true });

/** The upload's path a relative address leads to, if any. Web addresses and anchors lead nowhere. */
export function targetPath(fromKey: string, url: string): string | undefined {
  if (/^[a-z][a-z0-9+.-]*:/i.test(url) || url.startsWith("//") || url.startsWith("#")) return undefined;
  const clean = url.split("#")[0].split("?")[0];
  if (clean === "") return undefined;
  let decoded = clean;
  try {
    decoded = decodeURIComponent(clean);
  } catch {
    // Kept as written.
  }
  return normalPath(decoded.startsWith("/") ? decoded : folderOf(fromKey) + decoded);
}

/** A title that can be used, from what the file says or its name. */
function usableTitle(candidate: string | undefined, fallback: string): string {
  for (const title of [candidate, fallback.replace(/\.(md|markdown)$/i, ""), "Untitled"]) {
    const trimmed = [...(title ?? "").replace(/\p{C}/gu, " ").trim()].slice(0, 200).join("").trim();
    if (titleInput.safeParse(trimmed).success) return trimmed;
  }
  return "Untitled";
}

/** Stand-in IDs, one for each page or file of the upload, by its place in a list. */
const standIn = (kind: "8" | "9", index: number) =>
  `00000000-0000-4000-${kind}000-${index.toString(16).padStart(12, "0")}`;

const natural = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

const digest = (text: string) => createHash("sha256").update(text).digest("hex");

export type Upload = { name: string; bytes: Uint8Array };

/**
 * One ZIP, or Markdown files, as a plan. Limits are checked before anything is unpacked (D18).
 * Run in a worker thread (D25): see worker-pool.ts.
 */
export function readUploads(uploads: Upload[], fileBytes: number): ImportPlan {
  if (uploads.length > MAX_IMPORT_ENTRIES) throw new ZipRefusedError("too-many-entries");
  let total = 0;
  for (const upload of uploads) {
    if (upload.bytes.length > fileBytes) throw new ZipRefusedError("file-too-large");
    total += upload.bytes.length;
  }
  if (total > MAX_UNPACKED_BYTES) throw new ZipRefusedError("too-large-unpacked");
  const zips = uploads.filter((upload) => isZip(upload.bytes));
  if (zips.length > 1 || (zips.length === 1 && uploads.length > 1)) throw new ZipRefusedError("not-a-zip");
  const sources =
    zips.length === 1
      ? [...readZip(zips[0].bytes, { fileBytes })].map(([path, bytes]) => ({ path, bytes }))
      : uploads.map((upload) => ({ path: upload.name.split(/[\\/]/).at(-1) ?? upload.name, bytes: upload.bytes }));
  return planImport(sources);
}

export function planImport(sources: { path: string; bytes: Uint8Array }[]): ImportPlan {
  if (sources.length > MAX_IMPORT_ENTRIES) throw new ImportRefusedError("too-many-entries");
  const all = new Map<string, Uint8Array>();
  for (const { path, bytes } of sources) {
    const normal = normalPath(path);
    if (normal) all.set(normal, bytes);
  }
  const markdown = [...all.keys()].filter(isMarkdown);
  if (markdown.length === 0) throw new ImportRefusedError("no-pages");
  const markdownBytes = markdown.reduce((sum, path) => sum + all.get(path)!.length, 0);
  if (markdownBytes > MAX_IMPORT_MARKDOWN_BYTES) throw new ImportRefusedError("too-much-text");

  // "a/b.md" holds the pages in "a/b/". A folder without its own file becomes an empty page, if
  // there are pages inside it.
  const byLowerCase = new Map(markdown.map((key) => [key.toLowerCase(), key]));
  const folders = new Set<string>();
  const folderPage = (folder: string): string | null => {
    if (folder === "") return null;
    const own = byLowerCase.get(`${folder.slice(0, -1)}.md`.toLowerCase());
    if (own) return own;
    folders.add(folder);
    return folder;
  };
  const parentOf = new Map<string, string | null>();
  const queue = [...markdown];
  while (queue.length > 0) {
    const key = queue.shift()!;
    if (parentOf.has(key)) continue;
    const parent = folderPage(folderOf(key.replace(/\/$/, "")));
    parentOf.set(key, parent);
    if (parent && !parentOf.has(parent)) queue.push(parent);
  }
  if (parentOf.size > MAX_IMPORT_PAGES) throw new ImportRefusedError("too-many-pages");

  const children = new Map<string | null, string[]>();
  for (const [key, parent] of parentOf) children.set(parent, [...(children.get(parent) ?? []), key]);
  const ordered: string[] = [];
  const walk = (parent: string | null) => {
    const list = (children.get(parent) ?? []).sort((a, b) => natural.compare(baseName(a), baseName(b)));
    for (const key of list) {
      ordered.push(key);
      walk(key);
    }
  };
  walk(null);

  const pageIndex = new Map(markdown.map((key, index) => [key, index]));
  const fileIndex = new Map<string, number>();
  const pages = ordered.map((key): PlannedPage => {
    const parentKey = parentOf.get(key) ?? null;
    const plain = { key, parentKey, blocks: null, source: null, files: [] };
    if (folders.has(key)) return { ...plain, title: usableTitle(undefined, baseName(key)) };
    const bytes = all.get(key)!;
    if (bytes.length > MAX_CONTENT_BYTES) return { ...plain, title: usableTitle(undefined, baseName(key)), problem: "too-large" };
    let text: string;
    try {
      text = decoder.decode(bytes);
    } catch {
      return { ...plain, title: usableTitle(undefined, baseName(key)), problem: "not-utf8" };
    }
    const files = new Set<string>();
    const { title, blocks } = readMarkdownDocument(text, {
      file: (url, alt, image): MediaAttrs | undefined => {
        const target = targetPath(key, url);
        if (!target || isMarkdown(target) || !all.has(target)) return undefined;
        files.add(target);
        if (!fileIndex.has(target)) fileIndex.set(target, fileIndex.size);
        return {
          fileId: standIn("9", fileIndex.get(target)!),
          number: 1,
          shown: image ? "image" : "file",
          ...(alt && { alt: [...alt].slice(0, 500).join("") }),
        };
      },
      page: (url) => {
        const target = targetPath(key, url);
        const index = target === undefined ? undefined : pageIndex.get(target);
        return index === undefined ? undefined : standIn("8", index);
      },
    });
    const page: PlannedPage = {
      key,
      parentKey,
      title: usableTitle(title, baseName(key)),
      blocks: blocks.length > 0 ? blocks : [{ type: "paragraph" }],
      source: digest(text),
      files: [...files],
    };
    const problem = problemOf(page.blocks!);
    return problem ? { ...page, blocks: null, problem } : page;
  });
  const used = new Set(fileIndex.keys());
  return {
    pages,
    files: new Map([...used].map((path) => [path, all.get(path)!])),
    skipped: [...all.keys()].filter((path) => !isMarkdown(path) && !used.has(path)).sort(),
    markdownOrder: markdown,
    fileOrder: [...fileIndex.keys()],
  };
}

function problemOf(blocks: Block[]): ImportProblem | undefined {
  const content = { type: "doc", content: blocks };
  if (Buffer.byteLength(JSON.stringify(content)) > MAX_CONTENT_BYTES) return "too-large";
  try {
    parseContent(content);
    return undefined;
  } catch {
    return "invalid";
  }
}

/** What a file of the upload became on the page that uses it. */
export type PlacedFile = { fileId: string; shown: MediaAttrs["shown"] };

/**
 * The page's content, with links to other imported pages and its own files in place of the
 * stand-ins (D14, D16). Checked against the schema again.
 */
export function importedContent(
  plan: ImportPlan,
  page: PlannedPage,
  pageIds: ReadonlyMap<string, string>,
  files: ReadonlyMap<string, PlacedFile>,
): PageContent {
  if (!page.blocks) return { type: "doc", content: [{ type: "paragraph" }] };
  const pageFor = new Map(plan.markdownOrder.map((key, index) => [standIn("8", index), pageIds.get(key)]));
  const fileFor = new Map(plan.fileOrder.map((path, index) => [standIn("9", index), files.get(path)]));
  const json = JSON.stringify({ type: "doc", content: page.blocks }, (_, value: unknown) => {
    if (typeof value !== "object" || value === null) return value;
    const node = value as { type?: string; attrs?: Record<string, unknown> };
    if (node.type === "pageLink" && typeof node.attrs?.pageId === "string") {
      return { ...node, attrs: { pageId: pageFor.get(node.attrs.pageId) ?? node.attrs.pageId } };
    }
    if (node.type === "media" && typeof node.attrs?.fileId === "string") {
      const placed = fileFor.get(node.attrs.fileId);
      if (!placed) return value;
      // An image link to something that isn't a picture shows as a file.
      const shown = node.attrs.shown === "image" ? placed.shown : "file";
      return { ...node, attrs: { ...node.attrs, fileId: placed.fileId, shown } };
    }
    return value;
  });
  return parseContent(JSON.parse(json));
}