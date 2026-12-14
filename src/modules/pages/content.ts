import { AppError } from "@/infrastructure/errors/app-error";

import {
  CANVAS_EXTENT,
  DEFAULT_MACRO_LIMIT,
  isCanvasId,
  isCanvasLayout,
  isLineArrows,
  isLineDash,
  isLineSide,
  isShapeIcon,
  isShapeKind,
  MAX_CANVAS_DESCRIPTION,
  MAX_CANVAS_TEXT,
  MAX_CANVASES,
  MAX_LINES,
  MAX_SHAPE_SIZE,
  MAX_SHAPES,
  MIN_SHAPE_SIZE,
  type CanvasLayout,
  type LineArrows,
  type LineDash,
  type LineSide,
  type GenericIcon,
  type ShapeKind,
  isAlignment,
  isChildDepth,
  isCodeLanguage,
  isColor,
  isColumnLayout,
  isDate,
  isEmbedUrl,
  isLabelName,
  isMacroScope,
  isMediaAlignment,
  isMediaShown,
  isPanelKind,
  isStatusColor,
  isTocLevel,
  MAX_INCLUDES,
  MAX_MACRO_LABELS,
  MAX_MACRO_LIMIT,
  MAX_MACROS,
  MAX_DIAGRAM,
  MAX_DIAGRAM_DESCRIPTION,
  MAX_DIAGRAMS,
  MAX_EMBEDS,
  MAX_EXPAND_TITLE,
  MAX_MEDIA,
  MAX_MEDIA_TEXT,
  MAX_MEDIA_WIDTH,
  MIN_MEDIA_WIDTH,
  MAX_STATUS,
  MAX_TABLE_COLUMNS,
  MAX_TABLE_ROWS,
  type Alignment,
  type ChildDepth,
  type CodeLanguage,
  type Color,
  type ColumnLayout,
  type MacroScope,
  type MediaAlignment,
  type MediaShown,
  type PanelKind,
  type StatusColor,
  type TocLevel,
} from "./content-options";
import { isServiceKey } from "./cloud-services";
import { parseContentV1 } from "./content-v1";
import { parseContentV2 } from "./content-v2";
import { parseContentV3 } from "./content-v3";
import { parseContentV4 } from "./content-v4";
import { parseContentV5 } from "./content-v5";
import { SCHEMA_VERSION } from "./schema-version";

export { SCHEMA_VERSION };
export const MAX_CONTENT_BYTES = 1024 * 1024;
const MAX_DEPTH = 100;
/** Threads on the same text. */
export const MAX_COMMENT_MARKS = 20;

export type Mark =
  | { type: "bold" | "italic" | "underline" | "strike" | "code" }
  | { type: "textColor" | "highlight"; attrs: { color: Color } }
  | { type: "link"; attrs: { href: string } }
  | { type: "pageLink"; attrs: { pageId: string } }
  /** Where an inline comment thread is. Several can overlap (C1). */
  | { type: "comment"; attrs: { threadId: string } };

export type Inline =
  | { type: "text"; text: string; marks?: Mark[] }
  | { type: "hardBreak" }
  | { type: "mention"; attrs: { userId: string } }
  | { type: "status"; attrs: { label: string; color: StatusColor } };

type Aligned = { textAlign?: Alignment };
export type Task = {
  type: "taskItem";
  attrs: { id?: string; checked: boolean; assigneeId?: string; due?: string };
  content: Block[];
};
export type CellAttrs = {
  colspan?: number;
  rowspan?: number;
  colwidth?: number[];
  color?: Color;
};
export type Cell = { type: "tableCell" | "tableHeader"; attrs?: CellAttrs; content: Block[] };
export type Row = { type: "tableRow"; content?: Cell[] };
export type Column = { type: "column"; content: Block[] };

/** A file of this page, at one version. Nothing about the file itself is here. */
export type MediaAttrs = {
  fileId: string;
  number: number;
  shown: MediaShown;
  /** Part of the space across, as a percentage. All of it, or the image's own width, if not set. */
  width?: number;
  align?: MediaAlignment;
  caption?: string;
  alt?: string;
};

/** A shape in a drawing. Positions are of its top left corner, in the drawing's own units. */
export type ShapeAttrs = {
  id: string;
  kind: ShapeKind;
  x: number;
  y: number;
  width: number;
  height: number;
  text?: string;
  color?: Color;
  /**
   * Drawn on icon shapes only, which have at most one of these: one of our generic icons, a
   * built-in cloud service such as "aws.lambda", or an icon an admin uploaded (Phase 22 D3, D7).
   */
  icon?: GenericIcon;
  service?: string;
  iconId?: string;
  pageId?: string;
};
/** A line between two shapes. One whose shape is gone is kept and not drawn (D4). */
export type LineAttrs = {
  id: string;
  from: string;
  to: string;
  fromSide?: LineSide;
  toSide?: LineSide;
  text?: string;
  /** Solid if not set. */
  dash?: Exclude<LineDash, "solid">;
  /** At the end if not set. */
  arrows?: Exclude<LineArrows, "end">;
  color?: Color;
};
export type CanvasShape = { type: "canvasShape"; attrs: ShapeAttrs };
export type CanvasLine = { type: "canvasLine"; attrs: LineAttrs };
export type CanvasAttrs = { id: string; layout: CanvasLayout; description: string };
export type Canvas = { type: "canvas"; attrs: CanvasAttrs; content?: (CanvasShape | CanvasLine)[] };

export type Block =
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
  | Canvas
  | Macro;

/** Worked out for each reader when the page is read, never stored (11.4, Phase 12 D3). */
export type Macro =
  | { type: "tableOfContents"; attrs: { maxLevel: TocLevel } }
  | { type: "childPages"; attrs: { depth: ChildDepth } }
  /** No page until one is chosen. */
  | { type: "includePage"; attrs: { pageId?: string } }
  | { type: "labelPages"; attrs: { labels: string[]; scope: MacroScope; limit: number } }
  | { type: "recentPages"; attrs: { scope: MacroScope; limit: number } }
  | { type: "fileList" };

export type ListItem = { type: "listItem"; content: Block[] };
export type PageContent = { type: "doc"; content: Block[] };
export type ContentNode = Block | ListItem | Task | Inline | Row | Cell | Column | CanvasShape | CanvasLine;

export const EMPTY_CONTENT: PageContent = { type: "doc", content: [{ type: "paragraph" }] };

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** Only web and email addresses, so a link can never run anything. */
export function isSafeHref(value: string): boolean {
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
const WIDE = ["embed", "diagram", "media", "canvas"] as const;
const PLACES = {
  top: new Set<unknown>([...SIMPLE, "panel", "expand", "columns", "table", ...WIDE, ...MACROS]),
  simple: new Set<unknown>(SIMPLE),
  cell: new Set<unknown>([...SIMPLE, "panel", "media"]),
  column: new Set<unknown>([...SIMPLE, "panel", "table", ...WIDE, ...MACROS]),
  expand: new Set<unknown>([...SIMPLE, "panel", "columns", "table", ...WIDE, ...MACROS]),
};
type Place = keyof typeof PLACES;

type Counts = {
  embeds: number;
  diagrams: number;
  media: number;
  macros: number;
  includes: number;
  canvases: number;
};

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
    case "canvas":
      counts.canvases += 1;
      if (counts.canvases > MAX_CANVASES) refuse();
      return parseCanvas(raw);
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

function canvasId(value: unknown): string {
  return isCanvasId(value) ? value : refuse();
}

/** Plain text, which may run over several lines. Empty is the same as none. */
function canvasText(value: unknown): string | undefined {
  return plainText(value ?? "", MAX_CANVAS_TEXT) || undefined;
}

function parseShape(raw: Raw): CanvasShape {
  const attrs = attributes(raw.attrs, ["id", "kind", "x", "y", "width", "height", "text", "color", "icon", "service", "iconId", "pageId"]);
  if (!isShapeKind(attrs.kind)) refuse();
  if (attrs.color !== undefined && !isColor(attrs.color)) refuse();
  if (attrs.icon !== undefined && !isShapeIcon(attrs.icon)) refuse();
  if (attrs.service !== undefined && !isServiceKey(attrs.service)) refuse();
  // One source of icon at most (Phase 22 D3). An uploaded icon is checked for its form only, and
  // drawn as a placeholder if it is gone (D7).
  if ([attrs.icon, attrs.service, attrs.iconId].filter((value) => value !== undefined).length > 1) refuse();
  return {
    type: "canvasShape",
    attrs: present({
      id: canvasId(attrs.id),
      kind: attrs.kind,
      x: whole(attrs.x, -CANVAS_EXTENT, CANVAS_EXTENT),
      y: whole(attrs.y, -CANVAS_EXTENT, CANVAS_EXTENT),
      width: whole(attrs.width, MIN_SHAPE_SIZE, MAX_SHAPE_SIZE),
      height: whole(attrs.height, MIN_SHAPE_SIZE, MAX_SHAPE_SIZE),
      text: canvasText(attrs.text),
      color: attrs.color as Color | undefined,
      icon: attrs.icon as GenericIcon | undefined,
      service: attrs.service as string | undefined,
      iconId: attrs.iconId === undefined ? undefined : uuid(attrs.iconId),
      pageId: attrs.pageId === undefined ? undefined : uuid(attrs.pageId),
    }),
  };
}

function parseLine(raw: Raw): CanvasLine {
  const attrs = attributes(raw.attrs, ["id", "from", "to", "fromSide", "toSide", "text", "dash", "arrows", "color"]);
  for (const side of [attrs.fromSide, attrs.toSide]) if (side !== undefined && !isLineSide(side)) refuse();
  const dash = attrs.dash ?? "solid";
  const arrows = attrs.arrows ?? "end";
  if (!isLineDash(dash) || !isLineArrows(arrows)) refuse();
  if (attrs.color !== undefined && !isColor(attrs.color)) refuse();
  return {
    type: "canvasLine",
    attrs: present({
      id: canvasId(attrs.id),
      from: canvasId(attrs.from),
      to: canvasId(attrs.to),
      fromSide: attrs.fromSide as LineSide | undefined,
      toSide: attrs.toSide as LineSide | undefined,
      text: canvasText(attrs.text),
      dash: dash === "solid" ? undefined : dash,
      arrows: arrows === "end" ? undefined : arrows,
      color: attrs.color as Color | undefined,
    }),
  };
}

/** A drawing. Shapes and lines each have their own name, used once (D2). */
function parseCanvas(raw: Raw): Canvas {
  const attrs = attributes(raw.attrs, ["id", "layout", "description"]);
  const layout = attrs.layout ?? "free";
  if (!isCanvasLayout(layout)) refuse();
  const items = raw.content === undefined ? [] : list(raw.content);
  const content = items.map((item) => {
    const node = object(item, ["type", "attrs"]);
    if (node.type === "canvasShape") return parseShape(node);
    if (node.type === "canvasLine") return parseLine(node);
    return refuse();
  });
  const shapes = content.filter((node) => node.type === "canvasShape");
  if (shapes.length > MAX_SHAPES || content.length - shapes.length > MAX_LINES) refuse();
  for (const kind of ["canvasShape", "canvasLine"]) {
    const ids = content.filter((node) => node.type === kind).map((node) => node.attrs.id);
    if (new Set(ids).size !== ids.length) refuse();
  }
  return {
    type: "canvas",
    attrs: {
      id: canvasId(attrs.id),
      layout,
      description: plainText(attrs.description ?? "", MAX_CANVAS_DESCRIPTION),
    },
    ...(content.length > 0 && { content }),
  };
}

/** Checks content against the schema. Anything it doesn't know is refused, never dropped. */
export function parseContent(value: unknown): PageContent {
  const raw = object(value, ["type", "content"]);
  if (raw.type !== "doc") refuse();
  const counts = { embeds: 0, diagrams: 0, media: 0, macros: 0, includes: 0, canvases: 0 };
  return { type: "doc", content: parseBlocks(raw.content, "top", 1, counts) };
}

/** For content sent as text. The size is checked before it is read. */
export function parseContentText(text: string): PageContent {
  if (Buffer.byteLength(text) > MAX_CONTENT_BYTES) refuse();
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    refuse();
  }
  return parseContent(value);
}

/** Reads stored content of any schema version. Each allows everything the one before did. */
export function readContent(value: unknown, schemaVersion: number): PageContent {
  if (schemaVersion === 1) return parseContentV1(value);
  if (schemaVersion === 2) return parseContentV2(value);
  if (schemaVersion === 3) return parseContentV3(value);
  if (schemaVersion === 4) return parseContentV4(value);
  if (schemaVersion === 5) return parseContentV5(value);
  if (schemaVersion !== SCHEMA_VERSION) throw new Error("Unknown content schema version");
  return parseContent(value);
}

/** Visits every node inside the document. */
export function visitContent(content: PageContent, visit: (node: ContentNode) => void): void {
  const step = (node: ContentNode) => {
    visit(node);
    if ("content" in node) (node.content as ContentNode[] | undefined)?.forEach(step);
  };
  content.content.forEach(step);
}

/** The pages that content links to, from text and from drawn shapes (D10). */
export function linkedPageIds(content: PageContent): string[] {
  const found = new Set<string>();
  visitContent(content, (node) => {
    if (node.type === "canvasShape" && node.attrs.pageId) found.add(node.attrs.pageId);
    if (node.type !== "text") return;
    for (const mark of node.marks ?? []) {
      if (mark.type === "pageLink") found.add(mark.attrs.pageId);
    }
  });
  return [...found];
}

/** The uploaded icons that drawings in content use (Phase 22 D7, D10). */
export function uploadedIconIds(content: PageContent): string[] {
  const found = new Set<string>();
  visitContent(content, (node) => {
    if (node.type === "canvasShape" && node.attrs.iconId) found.add(node.attrs.iconId);
  });
  return [...found];
}

/** The people that content mentions or gives tasks to. */
export function namedUserIds(content: PageContent): string[] {
  const found = new Set<string>();
  visitContent(content, (node) => {
    if (node.type === "mention") found.add(node.attrs.userId);
    if (node.type === "taskItem" && node.attrs.assigneeId) found.add(node.attrs.assigneeId);
  });
  return [...found];
}

export function embedUrls(content: PageContent): string[] {
  const found = new Set<string>();
  visitContent(content, (node) => {
    if (node.type === "embed") found.add(node.attrs.url);
  });
  return [...found];
}

/** Gives an ID to each task that has none or repeats one, or to every task, as for a copy. */
export function withTaskIds(content: PageContent, options: { all?: boolean } = {}): PageContent {
  const copy = structuredClone(content);
  const seen = new Set<string>();
  visitContent(copy, (node) => {
    if (node.type !== "taskItem") return;
    const { id } = node.attrs;
    if (options.all || id === undefined || seen.has(id)) node.attrs.id = crypto.randomUUID();
    seen.add(node.attrs.id!);
  });
  return copy;
}

/** The file versions that content shows. */
export function fileReferences(content: PageContent): { fileId: string; number: number }[] {
  const found = new Map<string, { fileId: string; number: number }>();
  visitContent(content, (node) => {
    if (node.type !== "media") return;
    const { fileId, number } = node.attrs;
    found.set(`${fileId}:${number}`, { fileId, number });
  });
  return [...found.values()];
}

/** Content showing other file versions instead, as in a copy. */
export function withFiles(
  content: PageContent,
  replace: (from: { fileId: string; number: number }) => { fileId: string; number: number } | undefined,
): PageContent {
  const copy = structuredClone(content);
  visitContent(copy, (node) => {
    if (node.type === "media") Object.assign(node.attrs, replace(node.attrs));
  });
  return copy;
}

/** Content with these embeds as ordinary links. */
export function withoutEmbeds(content: PageContent, urls: ReadonlySet<string>): PageContent {
  const copy = structuredClone(content);
  const step = (node: { content?: unknown[] }) => {
    node.content = node.content?.map((child) => {
      const block = child as ContentNode;
      if (block.type === "embed" && urls.has(block.attrs.url)) {
        const { url } = block.attrs;
        const marks = isSafeHref(url) ? [{ type: "link", attrs: { href: url } }] : undefined;
        return { type: "paragraph", content: [{ type: "text", text: url, ...(marks && { marks }) }] };
      }
      if ("content" in block) step(block as { content?: unknown[] });
      return block;
    });
  };
  step(copy);
  return copy;
}
