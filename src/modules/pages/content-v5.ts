// Schema version 5, kept as it was so content published with it stays readable. Never changed.

import { AppError } from "@/infrastructure/errors/app-error";

const COLORS = ["gray", "red", "orange", "yellow", "green", "teal", "blue", "purple"] as const;
type Color = (typeof COLORS)[number];

const STATUS_COLORS = ["gray", "red", "yellow", "green", "blue", "purple"] as const;
type StatusColor = (typeof STATUS_COLORS)[number];

const ALIGNMENTS = ["left", "center", "right"] as const;
type Alignment = (typeof ALIGNMENTS)[number];

const PANEL_KINDS = ["info", "success", "warning", "error"] as const;
type PanelKind = (typeof PANEL_KINDS)[number];

const MEDIA_SHOWN = ["image", "video", "file"] as const;
type MediaShown = (typeof MEDIA_SHOWN)[number];
const MEDIA_ALIGNMENTS = ["left", "center", "right"] as const;
type MediaAlignment = (typeof MEDIA_ALIGNMENTS)[number];

/** The width of each column, as parts of the whole. */
const COLUMN_LAYOUTS = ["1-1", "1-2", "2-1", "1-1-1"] as const;
type ColumnLayout = (typeof COLUMN_LAYOUTS)[number];

/** Highlighting exists for these. */
const CODE_LANGUAGES = [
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
type CodeLanguage = (typeof CODE_LANGUAGES)[number];

const MAX_STATUS = 40;
const MAX_EXPAND_TITLE = 200;
const MAX_DIAGRAM = 20_000;
const MAX_DIAGRAM_DESCRIPTION = 500;
const MAX_TABLE_ROWS = 1_000;
const MAX_TABLE_COLUMNS = 50;
const MAX_EMBEDS = 50;
const MAX_DIAGRAMS = 50;
const MAX_MEDIA = 100;
const MAX_MEDIA_TEXT = 500;
const MIN_MEDIA_WIDTH = 10;
const MAX_MEDIA_WIDTH = 100;

/** Macros (11.4, Phase 12 D2). */
const MAX_MACROS = 20;
const MAX_INCLUDES = 5;
const MAX_MACRO_LABELS = 5;
const MAX_MACRO_LIMIT = 50;
const DEFAULT_MACRO_LIMIT = 10;
const TOC_LEVELS = [2, 3, 4] as const;
type TocLevel = (typeof TOC_LEVELS)[number];
const CHILD_DEPTHS = [1, 2, 3] as const;
type ChildDepth = (typeof CHILD_DEPTHS)[number];
const MACRO_SCOPES = ["space", "all"] as const;
type MacroScope = (typeof MACRO_SCOPES)[number];
/** A label as stored, already in lowercase (Phase 11 D13). */
function isLabelName(value: unknown): value is string {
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

const isColor = isOneOf(COLORS);
const isStatusColor = isOneOf(STATUS_COLORS);
const isAlignment = isOneOf(ALIGNMENTS);
const isPanelKind = isOneOf(PANEL_KINDS);
const isColumnLayout = isOneOf(COLUMN_LAYOUTS);
const isCodeLanguage = isOneOf(CODE_LANGUAGES);
const isMediaShown = isOneOf(MEDIA_SHOWN);
const isMediaAlignment = isOneOf(MEDIA_ALIGNMENTS);
const isMacroScope = isOneOf(MACRO_SCOPES);
const isTocLevel = (value: unknown): value is TocLevel =>
  (TOC_LEVELS as readonly unknown[]).includes(value);
const isChildDepth = (value: unknown): value is ChildDepth =>
  (CHILD_DEPTHS as readonly unknown[]).includes(value);

/** A real date, as YYYY-MM-DD. */
function isDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

/** An address that may be embedded if its site is allowed. */
function isEmbedUrl(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 2000 || /[\s\p{C}\\]/u.test(value)) return false;
  if (!/^https:\/\//i.test(value) || !URL.canParse(value)) return false;
  const url = new URL(value);
  return url.username === "" && url.password === "" && url.port === "" && url.hostname.includes(".");
}

const MAX_CONTENT_BYTES = 1024 * 1024;
const MAX_DEPTH = 100;
/** Threads on the same text. */
const MAX_COMMENT_MARKS = 20;

type Mark =
  | { type: "bold" | "italic" | "underline" | "strike" | "code" }
  | { type: "textColor" | "highlight"; attrs: { color: Color } }
  | { type: "link"; attrs: { href: string } }
  | { type: "pageLink"; attrs: { pageId: string } }
  /** Where an inline comment thread is. Several can overlap (C1). */
  | { type: "comment"; attrs: { threadId: string } };

type Inline =
  | { type: "text"; text: string; marks?: Mark[] }
  | { type: "hardBreak" }
  | { type: "mention"; attrs: { userId: string } }
  | { type: "status"; attrs: { label: string; color: StatusColor } };

type Aligned = { textAlign?: Alignment };
type Task = {
  type: "taskItem";
  attrs: { id?: string; checked: boolean; assigneeId?: string; due?: string };
  content: Block[];
};
type CellAttrs = {
  colspan?: number;
  rowspan?: number;
  colwidth?: number[];
  color?: Color;
};
type Cell = { type: "tableCell" | "tableHeader"; attrs?: CellAttrs; content: Block[] };
type Row = { type: "tableRow"; content?: Cell[] };
type Column = { type: "column"; content: Block[] };

/** A file of this page, at one version. Nothing about the file itself is here. */
type MediaAttrs = {
  fileId: string;
  number: number;
  shown: MediaShown;
  /** Part of the space across, as a percentage. All of it, or the image's own width, if not set. */
  width?: number;
  align?: MediaAlignment;
  caption?: string;
  alt?: string;
};

type Block =
  | { type: "paragraph"; attrs?: Aligned; content?: Inline[] }
  | { type: "heading"; attrs: { level: 1 | 2 | 3 | 4 } & Aligned; content?: Inline[] }
  | { type: "bulletList"; content: ListItem[] }
  | { type: "orderedList"; attrs?: { start: number }; content: ListItem[] }
  | { type: "taskList"; content: Task[] }
  | { type: "blockquote"; content: Block[] }
  | { type: "codeBlock"; attrs?: { language: CodeLanguage }; content?: { type: "text"; text: string }[] }
  | { type: "horizontalRule" }
  | { type: "panel"; attrs: { kind: PanelKind }; content: Block[] }
  | { type: "expand"; attrs: { title: string }; content: Block[] }
  | { type: "columns"; attrs: { layout: ColumnLayout }; content: Column[] }
  | { type: "table"; content: Row[] }
  | { type: "embed"; attrs: { url: string } }
  | { type: "diagram"; attrs: { code: string; description: string } }
  | { type: "media"; attrs: MediaAttrs }
  | Macro;

/** Worked out for each reader when the page is read, never stored (11.4, Phase 12 D3). */
type Macro =
  | { type: "tableOfContents"; attrs: { maxLevel: TocLevel } }
  | { type: "childPages"; attrs: { depth: ChildDepth } }
  /** No page until one is chosen. */
  | { type: "includePage"; attrs: { pageId?: string } }
  | { type: "labelPages"; attrs: { labels: string[]; scope: MacroScope; limit: number } }
  | { type: "recentPages"; attrs: { scope: MacroScope; limit: number } }
  | { type: "fileList" };

type ListItem = { type: "listItem"; content: Block[] };
export type PageContentV5 = { type: "doc"; content: Block[] };

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** Only web and email addresses, so a link can never run anything. */
function isSafeHref(value: string): boolean {
  if (value.length > 2000 || /[\s\p{C}]/u.test(value) || !/^(https?:\/\/|mailto:)/i.test(value)) {
    return false;
  }
  return URL.canParse(value);
}

function refuse(): never {
  throw new AppError("validation_failed");
}

type Raw = Record<string, unknown>;

/** A plain object holding only these keys. */
function object(value: unknown, keys: readonly string[]): Raw {
  if (typeof value !== "object" || value === null || Array.isArray(value)) refuse();
  const raw = value as Raw;
  for (const key of Object.keys(raw)) if (!keys.includes(key)) refuse();
  return raw;
}

/** Attributes holding only these keys. Null is the same as not being there. */
function attributes(value: unknown, keys: readonly string[]): Raw {
  const raw = object(value ?? {}, keys);
  return Object.fromEntries(Object.entries(raw).filter(([, item]) => item !== null));
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : refuse();
}

/** Text PostgreSQL can store in JSON. */
function plainText(value: unknown, max: number): string {
  if (typeof value !== "string" || value.length > max) refuse();
  if (value.includes("\u0000") || !value.isWellFormed()) refuse();
  return value;
}

function uuid(value: unknown): string {
  return typeof value === "string" && UUID.test(value) ? value : refuse();
}

function whole(value: unknown, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) refuse();
  return value;
}

/** Without the keys that have no value. */
function present<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as T;
}

function optionalAttrs<T extends object>(attrs: T): { attrs?: T } {
  const kept = present(attrs);
  return Object.keys(kept).length > 0 ? { attrs: kept } : {};
}

function parseMark(value: unknown): Mark {
  const raw = object(value, ["type", "attrs"]);
  switch (raw.type) {
    case "bold":
    case "italic":
    case "underline":
    case "strike":
    case "code":
      if (raw.attrs !== undefined) refuse();
      return { type: raw.type };
    case "textColor":
    case "highlight": {
      const { color } = object(raw.attrs, ["color"]);
      if (!isColor(color)) refuse();
      return { type: raw.type, attrs: { color } };
    }
    case "link": {
      const { href } = object(raw.attrs, ["href"]);
      if (typeof href !== "string" || !isSafeHref(href)) refuse();
      return { type: "link", attrs: { href } };
    }
    case "pageLink": {
      const { pageId } = object(raw.attrs, ["pageId"]);
      return { type: "pageLink", attrs: { pageId: uuid(pageId) } };
    }
    case "comment": {
      const { threadId } = object(raw.attrs, ["threadId"]);
      return { type: "comment", attrs: { threadId: uuid(threadId) } };
    }
    default:
      return refuse();
  }
}

function parseText(raw: Raw): string {
  const text = plainText(raw.text, MAX_CONTENT_BYTES);
  return text === "" ? refuse() : text;
}

function parseInline(value: unknown): Inline {
  const raw = object(value, ["type", "text", "marks", "attrs"]);
  if (raw.type !== "text") {
    // Marks on these have no effect.
    if (raw.text !== undefined) refuse();
    switch (raw.type) {
      case "hardBreak":
        if (raw.attrs !== undefined) refuse();
        return { type: "hardBreak" };
      case "mention":
        return {
          type: "mention",
          attrs: { userId: uuid(object(raw.attrs, ["userId"]).userId) },
        };
      case "status": {
        const attrs = object(raw.attrs, ["label", "color"]);
        const label = plainText(attrs.label, MAX_STATUS).trim();
        if (label === "" || !isStatusColor(attrs.color)) refuse();
        return { type: "status", attrs: { label, color: attrs.color } };
      }
      default:
        return refuse();
    }
  }
  if (raw.attrs !== undefined) refuse();
  const text = parseText(raw);
  if (raw.marks === undefined) return { type: "text", text };

  const marks = list(raw.marks).map(parseMark);
  // Each kind once, apart from comments, each once per thread.
  const kinds = marks.map((mark) => (mark.type === "comment" ? mark.attrs.threadId : mark.type));
  if (new Set(kinds).size !== marks.length) refuse();
  if (marks.filter((mark) => mark.type === "comment").length > MAX_COMMENT_MARKS) refuse();
  return { type: "text", text, marks };
}

function parseInlines(value: unknown): { content?: Inline[] } {
  return value === undefined ? {} : { content: list(value).map(parseInline) };
}

/** What may be where. Tables, columns and expands never hold themselves, even indirectly. */
const SIMPLE = [
  "paragraph",
  "heading",
  "bulletList",
  "orderedList",
  "taskList",
  "blockquote",
  "codeBlock",
  "horizontalRule",
] as const;
const MACROS = [
  "tableOfContents",
  "childPages",
  "includePage",
  "labelPages",
  "recentPages",
  "fileList",
] as const;
const PLACES = {
  top: new Set<unknown>([...SIMPLE, "panel", "expand", "columns", "table", "embed", "diagram", "media", ...MACROS]),
  simple: new Set<unknown>(SIMPLE),
  cell: new Set<unknown>([...SIMPLE, "panel", "media"]),
  column: new Set<unknown>([...SIMPLE, "panel", "table", "embed", "diagram", "media", ...MACROS]),
  expand: new Set<unknown>([...SIMPLE, "panel", "columns", "table", "embed", "diagram", "media", ...MACROS]),
};
type Place = keyof typeof PLACES;

type Counts = { embeds: number; diagrams: number; media: number; macros: number; includes: number };

function parseBlocks(value: unknown, place: Place, depth: number, counts: Counts): Block[] {
  const items = list(value);
  if (items.length === 0 || depth > MAX_DEPTH) refuse();
  return items.map((item) => parseBlock(item, place, depth, counts));
}

function parseItems<T>(
  value: unknown,
  type: string,
  keys: readonly string[],
  parse: (raw: Raw) => T,
): T[] {
  const items = list(value);
  if (items.length === 0) refuse();
  return items.map((item) => {
    const raw = object(item, ["type", ...keys]);
    if (raw.type !== type) refuse();
    return parse(raw);
  });
}

/** List items begin with a paragraph. */
function itemBlocks(value: unknown, depth: number, counts: Counts): Block[] {
  const content = parseBlocks(value, "simple", depth, counts);
  return content[0].type === "paragraph" ? content : refuse();
}

function parseListItems(value: unknown, depth: number, counts: Counts): ListItem[] {
  return parseItems(value, "listItem", ["content"], (raw) => ({
    type: "listItem",
    content: itemBlocks(raw.content, depth + 1, counts),
  }));
}

function parseTask(raw: Raw, depth: number, counts: Counts): Task {
  const attrs = attributes(raw.attrs, ["id", "checked", "assigneeId", "due"]);
  const checked = attrs.checked ?? false;
  if (typeof checked !== "boolean") refuse();
  if (attrs.due !== undefined && !isDate(attrs.due)) refuse();
  return {
    type: "taskItem",
    attrs: present({
      id: attrs.id === undefined ? undefined : uuid(attrs.id),
      checked,
      assigneeId: attrs.assigneeId === undefined ? undefined : uuid(attrs.assigneeId),
      due: attrs.due as string | undefined,
    }),
    content: itemBlocks(raw.content, depth + 1, counts),
  };
}

function parseCell(value: unknown, depth: number, counts: Counts): Cell {
  const raw = object(value, ["type", "attrs", "content"]);
  if (raw.type !== "tableCell" && raw.type !== "tableHeader") refuse();
  const attrs = attributes(raw.attrs, ["colspan", "rowspan", "colwidth", "color"]);
  const colspan = whole(attrs.colspan ?? 1, 1, MAX_TABLE_COLUMNS);
  const rowspan = whole(attrs.rowspan ?? 1, 1, MAX_TABLE_ROWS);
  if (attrs.color !== undefined && !isColor(attrs.color)) refuse();
  let colwidth: number[] | undefined;
  if (attrs.colwidth !== undefined) {
    // Zero means no set width.
    colwidth = list(attrs.colwidth).map((width) => Math.round(whole(width, 0, 2000)));
    if (colwidth.length !== colspan) refuse();
  }
  return {
    type: raw.type,
    ...optionalAttrs<CellAttrs>({
      colspan: colspan === 1 ? undefined : colspan,
      rowspan: rowspan === 1 ? undefined : rowspan,
      colwidth,
      color: attrs.color as Color | undefined,
    }),
    content: parseBlocks(raw.content, "cell", depth + 1, counts),
  };
}

/** Rows may be uneven, because merging two people's changes can leave them so. */
function parseTable(value: unknown, depth: number, counts: Counts): Row[] {
  const rows = parseItems<Row>(value, "tableRow", ["content"], (raw) => {
    if (raw.content === undefined) return { type: "tableRow" };
    const cells = list(raw.content).map((cell) => parseCell(cell, depth + 1, counts));
    const width = cells.reduce((sum, cell) => sum + (cell.attrs?.colspan ?? 1), 0);
    if (width > MAX_TABLE_COLUMNS) refuse();
    return { type: "tableRow", content: cells };
  });
  return rows.length > MAX_TABLE_ROWS ? refuse() : rows;
}

function parseBlock(value: unknown, place: Place, depth: number, counts: Counts): Block {
  const raw = object(value, ["type", "attrs", "content"]);
  if (!PLACES[place].has(raw.type)) refuse();
  const noAttrs = () => {
    if (raw.attrs !== undefined) refuse();
  };
  const noContent = () => {
    if (raw.content !== undefined) refuse();
  };
  switch (raw.type) {
    case "paragraph": {
      const { textAlign } = attributes(raw.attrs, ["textAlign"]);
      if (textAlign !== undefined && !isAlignment(textAlign)) refuse();
      return {
        type: "paragraph",
        ...optionalAttrs({ textAlign: textAlign === "left" ? undefined : textAlign }),
        ...parseInlines(raw.content),
      };
    }
    case "heading": {
      const { level, textAlign } = attributes(raw.attrs, ["level", "textAlign"]);
      if (level !== 1 && level !== 2 && level !== 3 && level !== 4) refuse();
      if (textAlign !== undefined && !isAlignment(textAlign)) refuse();
      return {
        type: "heading",
        attrs: present({ level, textAlign: textAlign === "left" ? undefined : textAlign }),
        ...parseInlines(raw.content),
      };
    }
    case "bulletList":
      noAttrs();
      return { type: "bulletList", content: parseListItems(raw.content, depth + 1, counts) };
    case "orderedList": {
      // The editor also sends the list's style, which is always the default here.
      const attrs = attributes(raw.attrs, ["start", "type"]);
      if (attrs.type !== undefined) refuse();
      return {
        type: "orderedList",
        attrs: { start: whole(attrs.start ?? 1, 0, 1_000_000) },
        content: parseListItems(raw.content, depth + 1, counts),
      };
    }
    case "taskList":
      noAttrs();
      return {
        type: "taskList",
        content: parseItems(raw.content, "taskItem", ["attrs", "content"], (item) =>
          parseTask(item, depth + 1, counts),
        ),
      };
    case "blockquote":
      noAttrs();
      return { type: "blockquote", content: parseBlocks(raw.content, "simple", depth + 1, counts) };
    case "codeBlock": {
      const { language } = attributes(raw.attrs, ["language"]);
      if (language !== undefined && !isCodeLanguage(language)) refuse();
      const content =
        raw.content === undefined
          ? undefined
          : list(raw.content).map((item) => {
              const part = object(item, ["type", "text"]);
              if (part.type !== "text") refuse();
              return { type: "text" as const, text: parseText(part) };
            });
      return {
        type: "codeBlock",
        ...(language !== undefined && { attrs: { language } }),
        ...(content && { content }),
      };
    }
    case "horizontalRule":
      noAttrs();
      noContent();
      return { type: "horizontalRule" };
    case "panel": {
      const { kind } = object(raw.attrs, ["kind"]);
      if (!isPanelKind(kind)) refuse();
      return {
        type: "panel",
        attrs: { kind },
        content: parseBlocks(raw.content, "simple", depth + 1, counts),
      };
    }
    case "expand": {
      const { title } = attributes(raw.attrs, ["title"]);
      return {
        type: "expand",
        attrs: { title: plainText(title ?? "", MAX_EXPAND_TITLE) },
        content: parseBlocks(raw.content, "expand", depth + 1, counts),
      };
    }
    case "columns": {
      const { layout } = object(raw.attrs, ["layout"]);
      if (!isColumnLayout(layout)) refuse();
      const content = parseItems<Column>(raw.content, "column", ["content"], (column) => ({
        type: "column",
        content: parseBlocks(column.content, "column", depth + 1, counts),
      }));
      // Two people's changes can leave a number that doesn't match the layout.
      return content.length > 3 ? refuse() : { type: "columns", attrs: { layout }, content };
    }
    case "table":
      noAttrs();
      return { type: "table", content: parseTable(raw.content, depth, counts) };
    case "embed": {
      noContent();
      const { url } = object(raw.attrs, ["url"]);
      counts.embeds += 1;
      if (counts.embeds > MAX_EMBEDS || !isEmbedUrl(url)) refuse();
      return { type: "embed", attrs: { url } };
    }
    case "diagram": {
      noContent();
      const attrs = attributes(raw.attrs, ["code", "description"]);
      counts.diagrams += 1;
      if (counts.diagrams > MAX_DIAGRAMS) refuse();
      return {
        type: "diagram",
        attrs: {
          code: plainText(attrs.code ?? "", MAX_DIAGRAM),
          description: plainText(attrs.description ?? "", MAX_DIAGRAM_DESCRIPTION),
        },
      };
    }
    case "media":
      noContent();
      counts.media += 1;
      if (counts.media > MAX_MEDIA) refuse();
      return { type: "media", attrs: parseMedia(raw.attrs) };
    case "tableOfContents":
    case "childPages":
    case "includePage":
    case "labelPages":
    case "recentPages":
    case "fileList":
      noContent();
      counts.macros += 1;
      if (counts.macros > MAX_MACROS) refuse();
      return parseMacro(raw, counts);
    default:
      return refuse();
  }
}

/** A macro's settings. Missing ones take their defaults, as the editor sends them all. */
function parseMacro(raw: Raw, counts: Counts): Macro {
  const limit = (value: unknown) => whole(value ?? DEFAULT_MACRO_LIMIT, 1, MAX_MACRO_LIMIT);
  const scope = (value: unknown): MacroScope => {
    const kept = value ?? "space";
    return isMacroScope(kept) ? kept : refuse();
  };
  switch (raw.type) {
    case "tableOfContents": {
      const { maxLevel = 3 } = attributes(raw.attrs, ["maxLevel"]);
      if (!isTocLevel(maxLevel)) refuse();
      return { type: "tableOfContents", attrs: { maxLevel } };
    }
    case "childPages": {
      const { depth = 1 } = attributes(raw.attrs, ["depth"]);
      if (!isChildDepth(depth)) refuse();
      return { type: "childPages", attrs: { depth } };
    }
    case "includePage": {
      const { pageId } = attributes(raw.attrs, ["pageId"]);
      counts.includes += 1;
      if (counts.includes > MAX_INCLUDES) refuse();
      return { type: "includePage", attrs: present({ pageId: pageId === undefined ? undefined : uuid(pageId) }) };
    }
    case "labelPages": {
      const attrs = attributes(raw.attrs, ["labels", "scope", "limit"]);
      const labels = list(attrs.labels ?? []);
      if (labels.length > MAX_MACRO_LABELS || !labels.every(isLabelName)) refuse();
      if (new Set(labels).size !== labels.length) refuse();
      return {
        type: "labelPages",
        attrs: { labels: labels as string[], scope: scope(attrs.scope), limit: limit(attrs.limit) },
      };
    }
    case "recentPages": {
      const attrs = attributes(raw.attrs, ["scope", "limit"]);
      return { type: "recentPages", attrs: { scope: scope(attrs.scope), limit: limit(attrs.limit) } };
    }
    default:
      // A file list has no settings.
      if (Object.keys(attributes(raw.attrs, [])).length > 0) refuse();
      return { type: "fileList" };
  }
}

function parseMedia(value: unknown): MediaAttrs {
  const attrs = attributes(value, ["fileId", "number", "shown", "width", "align", "caption", "alt"]);
  if (!isMediaShown(attrs.shown)) refuse();
  if (attrs.align !== undefined && !isMediaAlignment(attrs.align)) refuse();
  return present({
    fileId: uuid(attrs.fileId),
    number: whole(attrs.number, 1, 1_000_000),
    shown: attrs.shown,
    width:
      attrs.width === undefined
        ? undefined
        : whole(attrs.width, MIN_MEDIA_WIDTH, MAX_MEDIA_WIDTH),
    align: attrs.align === "center" ? undefined : (attrs.align as MediaAlignment | undefined),
    caption: plainText(attrs.caption ?? "", MAX_MEDIA_TEXT) || undefined,
    alt: plainText(attrs.alt ?? "", MAX_MEDIA_TEXT) || undefined,
  });
}

/** Checks content against the schema. Anything it doesn't know is refused, never dropped. */
export function parseContentV5(value: unknown): PageContentV5 {
  const raw = object(value, ["type", "content"]);
  if (raw.type !== "doc") refuse();
  const counts = { embeds: 0, diagrams: 0, media: 0, macros: 0, includes: 0 };
  return { type: "doc", content: parseBlocks(raw.content, "top", 1, counts) };
}
