import type { IconView } from "@/modules/drawing-icons/icon-tree";
import type { ChildPage, ListedPage, MacroFile } from "@/modules/pages/macros";
import type { PageContent } from "@/modules/pages/content";

// What an export holds, worked out for one person before anything is written (D1 to D8). The
// writers for Markdown and PDF only read it, so they can't reach anything the person can't export.

/** A file that content shows, readable by the person. */
export type ExportFile = {
  fileId: string;
  number: number;
  name: string;
  kind: string;
  size: number;
  width: number | null;
  height: number | null;
  objectKey: string;
};

/** Where a link to a page goes, from the page being written. Undefined: text only (D8). */
export type PageHref = (pageId: string, path: string | undefined) => string | undefined;

export type ExportMacro =
  | { type: "tableOfContents" }
  | { type: "childPages"; pages: ChildPage[] }
  | { type: "includePage"; state: "none" | "missing" | "self" }
  | { type: "includePage"; state: "link"; pageId: string; title: string; path: string }
  /** Included content the person can view but not export (C1). */
  | { type: "includePage"; state: "not-exported"; pageId: string; title: string; path: string }
  | { type: "includePage"; state: "shown"; page: ExportedContent & { id: string; title: string; path: string } }
  | { type: "labelPages"; pages: ListedPage[] }
  | { type: "recentPages"; pages: ListedPage[] }
  | { type: "fileList"; files: MacroFile[] };

export type ExportedContent = {
  content: PageContent;
  /** Paths in the app of linked pages the person can view. */
  links: Record<string, string>;
  people: Record<string, string>;
  /** By file key. Files missing here show as their caption or nothing. */
  files: Record<string, ExportFile>;
  /** Uploaded icons that drawings use, by ID (Phase 22 D15). */
  icons: Record<string, IconView>;
  macros: ExportMacro[];
};

export type ExportedPage = ExportedContent & {
  id: string;
  title: string;
  path: string;
  spaceName: string;
  number: number;
  publishedAt: Date;
  publishedBy: string;
  /** The nearest exported page above it, so pages never published move up a level (D2). */
  parentId: string | null;
};

export type ExportPlan = { pages: ExportedPage[]; exportedAt: Date; exportedBy: string };
