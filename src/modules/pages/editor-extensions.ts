import { Extension, Mark, mergeAttributes, Node, type Attribute } from "@tiptap/core";
import { CodeBlock } from "@tiptap/extension-code-block";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import StarterKit from "@tiptap/starter-kit";

import { isServiceKey } from "./cloud-services";
import type { Macro } from "./content";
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
  MAX_SHAPE_SIZE,
  MIN_SHAPE_SIZE,
  newCanvasId,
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
  MAX_MACRO_LABELS,
  MAX_MACRO_LIMIT,
  type MacroType,
  MAX_DIAGRAM,
  MAX_DIAGRAM_DESCRIPTION,
  MAX_EXPAND_TITLE,
  MAX_MEDIA_TEXT,
  MAX_MEDIA_WIDTH,
  MAX_STATUS,
  MIN_MEDIA_WIDTH,
} from "./content-options";
import { macroSummary } from "./macro-rules";

/** Kept in HTML as data, so copying and pasting inside the editor keeps it. */
function data<T>(
  attribute: string,
  name: string,
  fallback: T,
  read: (text: string) => T | undefined,
  options: Partial<Attribute> = {},
): Attribute {
  return {
    default: fallback,
    parseHTML: (element) => read(element.getAttribute(`data-${name}`) ?? "") ?? fallback,
    renderHTML: (attributes) => {
      const value: unknown = attributes[attribute];
      return value === null || value === undefined ? {} : { [`data-${name}`]: String(value) };
    },
    ...options,
  };
}

const only =
  <T extends string>(check: (value: unknown) => value is T) =>
  (value: string): T | undefined =>
    check(value) ? value : undefined;
const upTo = (max: number) => (value: string) => value.slice(0, max);
const uuid = (value: string) => (/^[0-9a-f-]{36}$/.test(value) ? value : undefined);

/** Links hold an address only. The server allows http, https and mailto. */
export const Link = Mark.create({
  name: "link",
  inclusive: false,
  excludes: "pageLink",
  addAttributes: () => ({ href: { default: "" } }),
  parseHTML: () => [{ tag: "a[href^='http:'], a[href^='https:'], a[href^='mailto:']" }],
  renderHTML: ({ mark }) => [
    "a",
    { href: String(mark.attrs.href), rel: "noopener noreferrer nofollow", class: "underline" },
    0,
  ],
});

/** Links to pages hold the page's ID, so they survive renames and moves. */
export const PageLink = Mark.create({
  name: "pageLink",
  inclusive: false,
  excludes: "link",
  addAttributes: () => ({
    pageId: {
      default: "",
      parseHTML: (element: HTMLElement) => element.getAttribute("data-page-id"),
      renderHTML: ({ pageId }: Record<string, unknown>) => ({ "data-page-id": String(pageId) }),
    },
  }),
  parseHTML: () => [{ tag: "span[data-page-id]" }],
  renderHTML: ({ HTMLAttributes }) => ["span", { ...HTMLAttributes, class: "underline" }, 0],
});

/**
 * Where an inline comment thread is (C1). Threads may overlap. Never taken from pasted HTML, so a
 * copy of the text doesn't carry the thread. The comment panel highlights threads that are open.
 */
export const CommentMark = Mark.create({
  name: "comment",
  inclusive: false,
  excludes: "",
  addAttributes: () => ({
    threadId: {
      default: "",
      renderHTML: ({ threadId }: Record<string, unknown>) => ({ "data-comment": String(threadId) }),
    },
  }),
  parseHTML: () => [],
  renderHTML: ({ HTMLAttributes }) => ["span", HTMLAttributes, 0],
});

/** Colors are names, so they can look right on any background. */
const colorMark = (name: string, attribute: string) =>
  Mark.create({
    name,
    excludes: `${name} code`,
    addAttributes: () => ({
      color: {
        default: "gray",
        parseHTML: (element: HTMLElement) =>
          only(isColor)(element.getAttribute(`data-${attribute}`) ?? "") ?? "gray",
        renderHTML: ({ color }: Record<string, unknown>) => ({
          [`data-${attribute}`]: String(color),
        }),
      },
    }),
    parseHTML: () => [{ tag: `span[data-${attribute}]` }],
    renderHTML: ({ HTMLAttributes }) => ["span", HTMLAttributes, 0],
  });
const TextColor = colorMark("textColor", "text-color");
const Highlight = colorMark("highlight", "highlight");

const Alignment = Extension.create({
  name: "alignment",
  addGlobalAttributes: () => [
    {
      types: ["paragraph", "heading"],
      attributes: {
        textAlign: {
          default: null,
          parseHTML: (element: HTMLElement) => {
            const value = only(isAlignment)(element.style.textAlign);
            return value === "left" ? null : (value ?? null);
          },
          renderHTML: ({ textAlign }: Record<string, unknown>) =>
            isAlignment(textAlign) ? { style: `text-align: ${textAlign}` } : {},
        },
      },
    },
  ],
});

/** Wide blocks are those not allowed everywhere. See PLACES in content.ts. */
const Document = Node.create({ name: "doc", topNode: true, content: "(block | wide | macro)+" });

export const Mention = Node.create({
  name: "mention",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addAttributes: () => ({ userId: data("userId", "user-id", null as string | null, uuid) }),
  parseHTML: () => [{ tag: "span[data-user-id]" }],
  renderHTML: ({ HTMLAttributes }) => ["span", HTMLAttributes, "@"],
});

const Status = Node.create({
  name: "status",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addAttributes: () => ({
    label: data("label", "status", "Status", upTo(MAX_STATUS)),
    color: data("color", "color", "gray", only(isStatusColor)),
  }),
  parseHTML: () => [{ tag: "span[data-status]" }],
  renderHTML: ({ node, HTMLAttributes }) => [
    "span",
    { ...HTMLAttributes, class: "status-label" },
    String(node.attrs.label),
  ],
});

const Panel = Node.create({
  name: "panel",
  group: "wide",
  content: "block+",
  defining: true,
  addAttributes: () => ({ kind: data("kind", "panel", "info", only(isPanelKind)) }),
  parseHTML: () => [{ tag: "div[data-panel]" }],
  renderHTML: ({ HTMLAttributes }) => ["div", HTMLAttributes, 0],
});

const Expand = Node.create({
  name: "expand",
  group: "wide",
  content: "(block | panel | columns | table | embed | diagram | media | canvas | macro)+",
  defining: true,
  isolating: true,
  addAttributes: () => ({ title: data("title", "expand", "", upTo(MAX_EXPAND_TITLE)) }),
  parseHTML: () => [{ tag: "div[data-expand]" }],
  renderHTML: ({ HTMLAttributes }) => ["div", HTMLAttributes, 0],
});

const Columns = Node.create({
  name: "columns",
  group: "wide",
  content: "column{1,3}",
  isolating: true,
  addAttributes: () => ({ layout: data("layout", "layout", "1-1", only(isColumnLayout)) }),
  parseHTML: () => [{ tag: "div[data-layout]" }],
  renderHTML: ({ HTMLAttributes }) => ["div", HTMLAttributes, 0],
});

const Column = Node.create({
  name: "column",
  content: "(block | panel | table | embed | diagram | media | canvas | macro)+",
  isolating: true,
  parseHTML: () => [{ tag: "div[data-column]" }],
  renderHTML: () => ["div", { "data-column": "" }, 0],
});

const Embed = Node.create({
  name: "embed",
  group: "wide",
  atom: true,
  addAttributes: () => ({ url: data("url", "embed", "", only(isEmbedUrl)) }),
  parseHTML: () => [
    {
      tag: "div[data-embed]",
      getAttrs: (element) => isEmbedUrl(element.getAttribute("data-embed")) && null,
    },
  ],
  renderHTML: ({ node, HTMLAttributes }) => ["div", HTMLAttributes, `Embed: ${String(node.attrs.url)}`],
});

const Diagram = Node.create({
  name: "diagram",
  group: "wide",
  atom: true,
  addAttributes: () => ({
    code: data("code", "diagram", "", upTo(MAX_DIAGRAM)),
    description: data("description", "description", "", upTo(MAX_DIAGRAM_DESCRIPTION)),
  }),
  parseHTML: () => [{ tag: "div[data-diagram]" }],
  renderHTML: ({ node, HTMLAttributes }) => [
    "div",
    HTMLAttributes,
    ["pre", {}, `Diagram\n${String(node.attrs.code)}`],
  ],
});

const between = (min: number, max: number) => (value: string) => {
  const number = Number(value);
  return Number.isInteger(number) && number >= min && number <= max ? number : undefined;
};

/** A file of this page. What it is and its name are looked up. */
const Media = Node.create({
  name: "media",
  group: "wide",
  atom: true,
  draggable: true,
  addAttributes: () => ({
    fileId: data("fileId", "file-id", "", uuid),
    number: data("number", "file-number", 1, between(1, 1_000_000)),
    shown: data("shown", "shown", "file", only(isMediaShown)),
    width: data("width", "width", null as number | null, between(MIN_MEDIA_WIDTH, MAX_MEDIA_WIDTH)),
    align: data("align", "align", null as string | null, only(isMediaAlignment)),
    caption: data("caption", "caption", "", upTo(MAX_MEDIA_TEXT)),
    alt: data("alt", "alt", "", upTo(MAX_MEDIA_TEXT)),
  }),
  parseHTML: () => [
    {
      tag: "div[data-file-id]",
      getAttrs: (element) => Boolean(uuid(element.getAttribute("data-file-id") ?? "")) && null,
    },
  ],
  renderHTML: ({ HTMLAttributes }) => ["div", HTMLAttributes, "File"],
});

/**
 * A drawing (3.12, D2). Each shape and line is a node of its own with plain values, so two people
 * changing different shapes merge. The page editor shows it with its own view; this HTML is for
 * copying and pasting, which gives a pasted drawing a new name.
 */
export const Canvas = Node.create({
  name: "canvas",
  group: "wide",
  atom: true,
  draggable: true,
  content: "(canvasShape | canvasLine)*",
  addAttributes: () => ({
    id: data("id", "canvas", "", () => newCanvasId()),
    // Not data-layout, which columns use.
    layout: data("layout", "canvas-layout", "free", only(isCanvasLayout)),
    description: data("description", "description", "", upTo(MAX_CANVAS_DESCRIPTION)),
  }),
  parseHTML: () => [{ tag: "div[data-canvas]" }],
  renderHTML: ({ HTMLAttributes }) => ["div", HTMLAttributes, 0],
});

const canvasId = (value: string) => (isCanvasId(value) ? value : undefined);
const nullable = <T>(read: (value: string) => T | undefined) => (value: string) =>
  value === "" ? undefined : read(value);

export const CanvasShape = Node.create({
  name: "canvasShape",
  atom: true,
  addAttributes: () => ({
    id: data("id", "shape", "", canvasId),
    kind: data("kind", "kind", "rectangle", only(isShapeKind)),
    x: data("x", "x", 0, between(-CANVAS_EXTENT, CANVAS_EXTENT)),
    y: data("y", "y", 0, between(-CANVAS_EXTENT, CANVAS_EXTENT)),
    width: data("width", "width", 160, between(MIN_SHAPE_SIZE, MAX_SHAPE_SIZE)),
    height: data("height", "height", 64, between(MIN_SHAPE_SIZE, MAX_SHAPE_SIZE)),
    text: data("text", "text", null as string | null, nullable(upTo(MAX_CANVAS_TEXT))),
    color: data("color", "color", null as string | null, only(isColor)),
    icon: data("icon", "icon", null as string | null, only(isShapeIcon)),
    service: data("service", "service", null as string | null, only(isServiceKey)),
    iconId: data("iconId", "icon-id", null as string | null, uuid),
    pageId: data("pageId", "page", null as string | null, uuid),
  }),
  parseHTML: () => [{ tag: "div[data-shape]" }],
  renderHTML: ({ HTMLAttributes }) => ["div", HTMLAttributes],
});

export const CanvasLine = Node.create({
  name: "canvasLine",
  atom: true,
  addAttributes: () => ({
    id: data("id", "line", "", canvasId),
    from: data("from", "from", "", canvasId),
    to: data("to", "to", "", canvasId),
    fromSide: data("fromSide", "from-side", null as string | null, only(isLineSide)),
    toSide: data("toSide", "to-side", null as string | null, only(isLineSide)),
    text: data("text", "text", null as string | null, nullable(upTo(MAX_CANVAS_TEXT))),
    dash: data("dash", "dash", "solid", only(isLineDash)),
    arrows: data("arrows", "arrows", "end", only(isLineArrows)),
    color: data("color", "color", null as string | null, only(isColor)),
  }),
  parseHTML: () => [{ tag: "div[data-line]" }],
  renderHTML: ({ HTMLAttributes }) => ["div", HTMLAttributes],
});

const scope = () => data("scope", "scope", "space", only(isMacroScope));
const limit = () => data("limit", "limit", DEFAULT_MACRO_LIMIT, between(1, MAX_MACRO_LIMIT));

/** Macros show their settings while editing. Readers see results after publishing (D4). */
const macro = (name: MacroType, attributes: () => Record<string, Attribute>) =>
  Node.create({
    name,
    group: "macro",
    atom: true,
    draggable: true,
    addAttributes: attributes,
    parseHTML: () => [{ tag: `div[data-macro="${name}"]` }],
    renderHTML: ({ node, HTMLAttributes }) => [
      "div",
      { ...HTMLAttributes, "data-macro": name, class: "macro macro-card" },
      macroSummary({ type: name, attrs: node.attrs } as Macro),
    ],
  });

const labelList: Attribute = {
  default: [],
  parseHTML: (element) =>
    (element.getAttribute("data-labels") ?? "")
      .split(",")
      .filter(isLabelName)
      .slice(0, MAX_MACRO_LABELS),
  renderHTML: ({ labels }: Record<string, unknown>) =>
    Array.isArray(labels) && labels.length > 0 ? { "data-labels": labels.join(",") } : {},
};

const Macros = [
  macro("tableOfContents", () => ({
    maxLevel: data("maxLevel", "max-level", 3, (value) => {
      const level = Number(value);
      return isTocLevel(level) ? level : undefined;
    }),
  })),
  macro("childPages", () => ({
    depth: data("depth", "depth", 1, (value) => {
      const depth = Number(value);
      return isChildDepth(depth) ? depth : undefined;
    }),
  })),
  macro("includePage", () => ({ pageId: data("pageId", "include-id", null as string | null, uuid) })),
  macro("labelPages", () => ({ labels: labelList, scope: scope(), limit: limit() })),
  macro("recentPages", () => ({ scope: scope(), limit: limit() })),
  macro("fileList", () => ({})),
];

const PageTaskItem = TaskItem.extend({
  content: "paragraph block*",
  addAttributes() {
    return {
      ...this.parent?.(),
      id: data("id", "id", null as string | null, uuid, { keepOnSplit: false }),
      assigneeId: data("assigneeId", "assignee-id", null as string | null, uuid, { keepOnSplit: false }),
      due: data("due", "due", null as string | null, only(isDate), { keepOnSplit: false }),
    };
  },
}).configure({ nested: true });

const span = (name: "colspan" | "rowspan"): Attribute => ({
  default: 1,
  parseHTML: (element) => Math.max(1, Number.parseInt(element.getAttribute(name) ?? "1", 10) || 1),
  renderHTML: (attributes) => (attributes[name] === 1 ? {} : { [name]: attributes[name] as number }),
});
const cellAttributes = () => ({
  colspan: span("colspan"),
  rowspan: span("rowspan"),
  colwidth: {
    default: null,
    parseHTML: (element: HTMLElement) => {
      const widths = (element.getAttribute("data-colwidth") ?? "")
        .split(",")
        .map((width) => Number.parseInt(width, 10));
      const spans = Number.parseInt(element.getAttribute("colspan") ?? "1", 10) || 1;
      return widths.length === spans && widths.every((width) => width >= 0 && width <= 2000)
        ? widths
        : null;
    },
    renderHTML: ({ colwidth }: Record<string, unknown>) =>
      Array.isArray(colwidth) ? { "data-colwidth": colwidth.join(",") } : {},
  },
  color: data("color", "cell-color", null as string | null, only(isColor)),
});

const cellContent = "(block | panel | media)+";

/** Must match the schema in content.ts. A test compares them. */
export const editorExtensions = [
  StarterKit.configure({
    document: false,
    heading: { levels: [1, 2, 3, 4] },
    codeBlock: false,
    link: false,
    trailingNode: false,
    // Live editing has its own, which undoes only your changes.
    undoRedo: false,
  }),
  Document,
  Alignment,
  Link,
  PageLink,
  CommentMark,
  TextColor,
  Highlight,
  Mention,
  Status,
  CodeBlock.extend({
    addAttributes: () => ({
      language: {
        default: null,
        parseHTML: (element: HTMLElement) => {
          const names = [element, element.firstElementChild].flatMap((item) => [
            item?.getAttribute("data-language") ?? "",
            ...(item?.className.match(/language-(\w+)/)?.slice(1) ?? []),
          ]);
          return names.find(isCodeLanguage) ?? null;
        },
        renderHTML: ({ language }: Record<string, unknown>) =>
          isCodeLanguage(language) ? { "data-language": language } : {},
      },
    }),
    renderHTML: ({ HTMLAttributes }) => ["pre", mergeAttributes(HTMLAttributes), ["code", {}, 0]],
  }),
  TaskList,
  PageTaskItem,
  Panel,
  Expand,
  Columns,
  Column,
  Embed,
  Diagram,
  Media,
  Canvas,
  CanvasShape,
  CanvasLine,
  ...Macros,
  Table.extend({ group: "wide" }).configure({ resizable: true, cellMinWidth: 40 }),
  TableRow,
  TableHeader.extend({ content: cellContent, addAttributes: cellAttributes }),
  TableCell.extend({ content: cellContent, addAttributes: cellAttributes }),
];
