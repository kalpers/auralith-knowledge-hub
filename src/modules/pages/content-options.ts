/** What each kind of content may be. Safe to use in the browser and on the server. */

export const COLORS = ["gray", "red", "orange", "yellow", "green", "teal", "blue", "purple"] as const;
export type Color = (typeof COLORS)[number];

export const STATUS_COLORS = ["gray", "red", "yellow", "green", "blue", "purple"] as const;
export type StatusColor = (typeof STATUS_COLORS)[number];

export const ALIGNMENTS = ["left", "center", "right"] as const;
export type Alignment = (typeof ALIGNMENTS)[number];

export const PANEL_KINDS = ["info", "success", "warning", "error"] as const;
export type PanelKind = (typeof PANEL_KINDS)[number];
export const PANELS: Record<PanelKind, { label: string; icon: string }> = {
  info: { label: "Information", icon: "ⓘ" },
  success: { label: "Success", icon: "✓" },
  warning: { label: "Warning", icon: "⚠" },
  error: { label: "Error", icon: "✕" },
};

export const MEDIA_SHOWN = ["image", "video", "file"] as const;
export type MediaShown = (typeof MEDIA_SHOWN)[number];
export const MEDIA_ALIGNMENTS = ["left", "center", "right"] as const;
export type MediaAlignment = (typeof MEDIA_ALIGNMENTS)[number];

/** The width of each column, as parts of the whole. */
export const COLUMN_LAYOUTS = ["1-1", "1-2", "2-1", "1-1-1"] as const;
export type ColumnLayout = (typeof COLUMN_LAYOUTS)[number];

/** Highlighting exists for these. */
export const CODE_LANGUAGES = [
  "arduino",
  "bash",
  "c",
  "cpp",
  "csharp",
  "css",
  "diff",
  "go",
  "graphql",
  "ini",
  "java",
  "javascript",
  "json",
  "kotlin",
  "less",
  "lua",
  "makefile",
  "markdown",
  "objectivec",
  "perl",
  "php",
  "python",
  "r",
  "ruby",
  "rust",
  "scss",
  "shell",
  "sql",
  "swift",
  "typescript",
  "vbnet",
  "wasm",
  "xml",
  "yaml",
] as const;
export type CodeLanguage = (typeof CODE_LANGUAGES)[number];

export const MAX_STATUS = 40;
export const MAX_EXPAND_TITLE = 200;
export const MAX_DIAGRAM = 20_000;
export const MAX_DIAGRAM_DESCRIPTION = 500;
export const MAX_TABLE_ROWS = 1_000;
export const MAX_TABLE_COLUMNS = 50;
export const MAX_EMBEDS = 50;
export const MAX_DIAGRAMS = 50;
export const MAX_MEDIA = 100;
export const MAX_MEDIA_TEXT = 500;
export const MIN_MEDIA_WIDTH = 10;
export const MAX_MEDIA_WIDTH = 100;

/** Drawn diagrams (3.12, Phase 21). A mind map lays itself out; a free drawing is placed by hand. */
export const CANVAS_LAYOUTS = ["free", "mindmap"] as const;
export type CanvasLayout = (typeof CANVAS_LAYOUTS)[number];
export const SHAPE_KINDS = [
  "rectangle",
  "rounded",
  "ellipse",
  "text",
  "note",
  "container",
  "terminal",
  "decision",
  "data",
  "document",
  "database",
  "subprocess",
  "lane",
  "central",
  "topic",
  "icon",
] as const;
export type ShapeKind = (typeof SHAPE_KINDS)[number];
/** Drawn under everything else. Moving one moves what is inside it (D13). */
export const HOLDER_KINDS: readonly ShapeKind[] = ["container", "lane"];
/** Our own generic IT icons, offered in the palette (D11). */
export const SHAPE_ICONS = [
  "server",
  "database",
  "queue",
  "storage",
  "user",
  "group",
  "browser",
  "mobile",
  "firewall",
  "loadBalancer",
  "network",
  "api",
  "cloud",
  "function",
  "containerImage",
  "key",
] as const;
/**
 * Our own category icons, which cloud services are drawn with (Phase 22 D2). Not offered on their
 * own: a service shape names one through its service.
 */
export const CATEGORY_ICONS = [
  "virtualMachine",
  "cluster",
  "disk",
  "fileShare",
  "documentStore",
  "cache",
  "warehouse",
  "lake",
  "pipeline",
  "stream",
  "topic",
  "eventBus",
  "workflow",
  "schedule",
  "contentDelivery",
  "nameService",
  "identity",
  "shield",
  "monitoring",
  "model",
  "ai",
  "notebook",
  "dashboard",
  "table",
  "catalog",
  "email",
  "chat",
  "documents",
  "app",
  "share",
  "device",
  "schema",
  "settings",
  "scale",
  "namespace",
] as const;
export type GenericIcon = (typeof SHAPE_ICONS)[number];
export type ShapeIcon = GenericIcon | (typeof CATEGORY_ICONS)[number];
export const SHAPE_NAMES: Record<ShapeKind, string> = {
  rectangle: "Rectangle",
  rounded: "Rounded rectangle",
  ellipse: "Ellipse",
  text: "Text",
  note: "Note",
  container: "Container",
  terminal: "Start or end",
  decision: "Decision",
  data: "Input or output",
  document: "Document",
  database: "Database",
  subprocess: "Subprocess",
  lane: "Lane",
  central: "Central topic",
  topic: "Topic",
  icon: "Icon",
};
export const ICON_NAMES: Record<GenericIcon, string> = {
  server: "Server",
  database: "Database",
  queue: "Queue",
  storage: "Storage",
  user: "Person",
  group: "Group of people",
  browser: "Web browser",
  mobile: "Mobile device",
  firewall: "Firewall",
  loadBalancer: "Load balancer",
  network: "Network",
  api: "API",
  cloud: "Cloud",
  function: "Function",
  containerImage: "Container image",
  key: "Key or secret",
};
export const LINE_SIDES = ["top", "right", "bottom", "left"] as const;
export type LineSide = (typeof LINE_SIDES)[number];
export const LINE_DASHES = ["solid", "dashed"] as const;
export type LineDash = (typeof LINE_DASHES)[number];
export const LINE_ARROWS = ["none", "end", "both"] as const;
export type LineArrows = (typeof LINE_ARROWS)[number];
export const MAX_CANVASES = 20;
export const MAX_SHAPES = 500;
export const MAX_LINES = 800;
export const MAX_CANVAS_TEXT = 200;
export const MAX_CANVAS_DESCRIPTION = 500;
/** How far from the middle a shape may be placed, either way. */
export const CANVAS_EXTENT = 100_000;
export const MIN_SHAPE_SIZE = 8;
export const MAX_SHAPE_SIZE = 4_000;

/** Macros (11.4, Phase 12 D2). */
export const MAX_MACROS = 20;
export const MAX_INCLUDES = 5;
export const MAX_MACRO_LABELS = 5;
export const MAX_MACRO_LIMIT = 50;
export const DEFAULT_MACRO_LIMIT = 10;
export const TOC_LEVELS = [2, 3, 4] as const;
export type TocLevel = (typeof TOC_LEVELS)[number];
export const CHILD_DEPTHS = [1, 2, 3] as const;
export type ChildDepth = (typeof CHILD_DEPTHS)[number];
export const MACRO_SCOPES = ["space", "all"] as const;
export type MacroScope = (typeof MACRO_SCOPES)[number];
export const MACRO_TYPES = [
  "tableOfContents",
  "childPages",
  "includePage",
  "labelPages",
  "recentPages",
  "fileList",
] as const;
export type MacroType = (typeof MACRO_TYPES)[number];
export const MACRO_NAMES: Record<MacroType, string> = {
  tableOfContents: "Table of contents",
  childPages: "Child pages",
  includePage: "Include page",
  labelPages: "Pages by label",
  recentPages: "Recently updated",
  fileList: "File list",
};

/** A label as stored, already in lowercase (Phase 11 D13). */
export function isLabelName(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value === value.normalize("NFKC").trim().toLowerCase() &&
    /^[\p{L}\p{M}\p{N}_-]{1,50}$/u.test(value)
  );
}

const isOneOf =
  <T extends string>(values: readonly T[]) =>
  (value: unknown): value is T =>
    (values as readonly unknown[]).includes(value);

export const isColor = isOneOf(COLORS);
export const isStatusColor = isOneOf(STATUS_COLORS);
export const isAlignment = isOneOf(ALIGNMENTS);
export const isPanelKind = isOneOf(PANEL_KINDS);
export const isColumnLayout = isOneOf(COLUMN_LAYOUTS);
export const isCodeLanguage = isOneOf(CODE_LANGUAGES);
export const isMediaShown = isOneOf(MEDIA_SHOWN);
export const isMediaAlignment = isOneOf(MEDIA_ALIGNMENTS);
export const isMacroScope = isOneOf(MACRO_SCOPES);
export const isCanvasLayout = isOneOf(CANVAS_LAYOUTS);
export const isShapeKind = isOneOf(SHAPE_KINDS);
/** Only the generic icons may be stored as a shape's icon; services bring their own (D3). */
export const isShapeIcon = isOneOf(SHAPE_ICONS);
export const isLineSide = isOneOf(LINE_SIDES);
export const isLineDash = isOneOf(LINE_DASHES);
export const isLineArrows = isOneOf(LINE_ARROWS);

/** A drawing's, shape's or line's own name, made by the editor. */
export function isCanvasId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(value);
}

export function newCanvasId(): string {
  return crypto.randomUUID().replaceAll("-", "");
}
export const isTocLevel = (value: unknown): value is TocLevel =>
  (TOC_LEVELS as readonly unknown[]).includes(value);
export const isChildDepth = (value: unknown): value is ChildDepth =>
  (CHILD_DEPTHS as readonly unknown[]).includes(value);

/** A real date, as YYYY-MM-DD. */
export function isDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

/** An address that may be embedded if its site is allowed. */
export function isEmbedUrl(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 2000 || /[\s\p{C}\\]/u.test(value)) return false;
  if (!/^https:\/\//i.test(value) || !URL.canParse(value)) return false;
  const url = new URL(value);
  return url.username === "" && url.password === "" && url.port === "" && url.hostname.includes(".");
}
