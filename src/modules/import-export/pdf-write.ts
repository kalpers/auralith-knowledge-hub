import { fileKey } from "@/modules/files/file-views";
import { canvasOutline, canvasSvg } from "@/modules/pages/canvas-export";
import { PANELS, type Color, type PanelKind } from "@/modules/pages/content-options";
import type { Block, Canvas, Cell, Inline, Mark, Row } from "@/modules/pages/content";

import type { ExportedContent, ExportedPage, ExportFile, ExportMacro, ExportPlan, PageHref } from "./export-model";

// Page content as a pdfmake document (D6, D7). Only the content JSON is read, and nothing in it is
// run. Images are given as bytes, so pdfmake never reads a path or an address.

export type Paper = "A4" | "LETTER";
export const PAPER_WIDTH: Record<Paper, number> = { A4: 595.28, LETTER: 612 };
const MARGIN = 54;

/** Drawn as pictures. Every other kind shows as its name (D7). */
export const DRAWN_KINDS: ReadonlySet<string> = new Set(["image/png", "image/jpeg"]);

type Node = Record<string, unknown> | string;
type Text = Record<string, unknown>;

export type PdfContext = {
  page: PageHref;
  url: (path: string) => string;
  /** The key of a picture in the document's images, if it is drawn. */
  image: (file: ExportFile) => string | undefined;
  width: number;
};

const TEXT_COLORS: Record<Color, string> = {
  gray: "#4b5563",
  red: "#b91c1c",
  orange: "#c2410c",
  yellow: "#a16207",
  green: "#15803d",
  teal: "#0f766e",
  blue: "#1d4ed8",
  purple: "#7e22ce",
};
const LIGHT_COLORS: Record<Color, string> = {
  gray: "#f3f4f6",
  red: "#fee2e2",
  orange: "#ffedd5",
  yellow: "#fef9c3",
  green: "#dcfce7",
  teal: "#ccfbf1",
  blue: "#dbeafe",
  purple: "#f3e8ff",
};
const PANEL_COLORS: Record<PanelKind, string> = {
  info: LIGHT_COLORS.blue,
  success: LIGHT_COLORS.green,
  warning: LIGHT_COLORS.yellow,
  error: LIGHT_COLORS.red,
};
/** Links in the app's accent, as on screen in light mode (Phase 16, D15). */
const LINK = "#0f6b66";

const HEADING_SIZES = { 1: 18, 2: 15, 3: 13, 4: 11.5 } as const;

type Writer = { context: PdfContext; content: ExportedContent; macro: number; width: number };

/** A link as pdfmake takes it: a place in this document, or an address. */
function linkProps(href: string | undefined): Text {
  if (!href) return {};
  return href.startsWith("#") ? { linkToDestination: href.slice(1) } : { link: href };
}

function hrefOf(writer: Writer, marks: Mark[] | undefined): string | undefined {
  for (const mark of marks ?? []) {
    if (mark.type === "link") return mark.attrs.href;
    if (mark.type === "pageLink") return writer.context.page(mark.attrs.pageId, writer.content.links[mark.attrs.pageId]);
  }
  return undefined;
}

function styleOf(writer: Writer, marks: Mark[] | undefined): Text {
  const style: Text = {};
  for (const mark of marks ?? []) {
    if (mark.type === "bold") style.bold = true;
    else if (mark.type === "italic") style.italics = true;
    else if (mark.type === "underline") style.decoration ??= "underline";
    else if (mark.type === "strike") style.decoration = "lineThrough";
    else if (mark.type === "code") Object.assign(style, { font: "NotoSansMono", background: "#f3f4f6" });
    else if (mark.type === "textColor") style.color = TEXT_COLORS[mark.attrs.color];
    else if (mark.type === "highlight") style.background = LIGHT_COLORS[mark.attrs.color];
  }
  const href = hrefOf(writer, marks);
  if (href) Object.assign(style, linkProps(href), { color: LINK, decoration: "underline" });
  return style;
}

function inlines(writer: Writer, nodes: Inline[] | undefined): Text[] {
  return (nodes ?? []).map((node): Text => {
    switch (node.type) {
      case "text":
        return { text: node.text, ...styleOf(writer, node.marks) };
      case "hardBreak":
        return { text: "\n" };
      case "mention":
        return { text: `@${writer.content.people[node.attrs.userId] ?? "Someone"}`, bold: true };
      case "status":
        return { text: ` ${node.attrs.label.toUpperCase()} `, bold: true, fontSize: 8, background: "#e5e7eb" };
    }
  });
}

const paragraph = (text: Text[] | string, extra: Text = {}): Node => ({
  text: Array.isArray(text) && text.length === 0 ? " " : text,
  margin: [0, 0, 0, 6],
  ...extra,
});

/** One cell holding content, with a fill or a line on its left. */
function boxed(stack: Node[], options: { fill?: string; rule?: string }): Node {
  return {
    table: { widths: ["*"], body: [[{ stack, ...(options.fill && { fillColor: options.fill }) }]] },
    layout: {
      hLineWidth: () => 0,
      vLineWidth: (index: number) => (index === 0 && options.rule ? 2 : 0),
      vLineColor: () => options.rule ?? "#ffffff",
      paddingLeft: () => 8,
      paddingRight: () => 8,
      paddingTop: () => 6,
      paddingBottom: () => 2,
    },
    margin: [0, 0, 0, 8],
  };
}

function code(text: string, label?: string): Node {
  return boxed(
    [
      ...(label ? [{ text: label, italics: true, fontSize: 8, color: "#4b5563", margin: [0, 0, 0, 4] }] : []),
      { text: text || " ", font: "NotoSansMono", fontSize: 8.5, preserveLeadingSpaces: true, margin: [0, 0, 0, 4] },
    ],
    { fill: "#f3f4f6" },
  );
}

function pageLink(writer: Writer, id: string, title: string, path: string): Text {
  const href = writer.context.page(id, path);
  return { text: title, ...(href && { ...linkProps(href), color: LINK, decoration: "underline" }) };
}

type Listed = { id: string; title: string; path: string; children?: Listed[] };
function pageList(writer: Writer, pages: Listed[]): Node {
  if (pages.length === 0) return paragraph("No pages.", { italics: true, color: "#4b5563" });
  const items = (list: Listed[]): Node[] =>
    list.map((page) =>
      page.children && page.children.length > 0
        ? { stack: [{ text: [pageLink(writer, page.id, page.title, page.path)] }, { ul: items(page.children) }] }
        : { text: [pageLink(writer, page.id, page.title, page.path)] },
    );
  return { ul: items(pages), margin: [0, 0, 0, 6] };
}

function headingTexts(nodes: Block[], maxLevel: number): { level: number; text: string }[] {
  const found: { level: number; text: string }[] = [];
  const step = (node: Block) => {
    if (node.type === "heading" && node.attrs.level <= maxLevel) {
      const text = (node.content ?? []).map((part) => (part.type === "text" ? part.text : "")).join("").trim();
      if (text) found.push({ level: node.attrs.level, text });
    }
    if (node.type === "columns") node.content.forEach((column) => column.content.forEach(step));
    else if (node.type === "expand" || node.type === "panel") node.content.forEach(step);
  };
  nodes.forEach(step);
  return found;
}

function macro(writer: Writer, result: ExportMacro | undefined, maxLevel: number): Node[] {
  if (!result) return [];
  switch (result.type) {
    case "tableOfContents": {
      const found = headingTexts(writer.content.content.content, maxLevel);
      if (found.length === 0) return [];
      const top = Math.min(...found.map(({ level }) => level));
      return found.map(({ level, text }) => ({ text, margin: [(level - top) * 12, 0, 0, 2] }));
    }
    case "childPages":
    case "labelPages":
    case "recentPages":
      return [pageList(writer, result.pages)];
    case "fileList":
      return [
        {
          ul: result.files.map((file) => ({
            text: file.name,
            link: writer.context.url(`/api/files/${file.fileId}/${file.number}?download`),
            color: LINK,
          })),
          margin: [0, 0, 0, 6],
        },
      ];
    case "includePage":
      switch (result.state) {
        case "shown":
          return contentNodes(result.page, writer.context, writer.width);
        case "link":
          return [paragraph([pageLink(writer, result.pageId, result.title, result.path)])];
        case "not-exported":
          return [
            paragraph([
              { text: "This included page isn't part of the export: ", italics: true },
              pageLink(writer, result.pageId, result.title, result.path),
            ]),
          ];
        default:
          return [];
      }
  }
}

function table(writer: Writer, rows: Row[]): Node {
  const grid: (Node | null | undefined)[][] = rows.map(() => []);
  let width = 1;
  rows.forEach((row, y) => {
    let x = 0;
    for (const cell of row.content ?? []) {
      while (grid[y][x] !== undefined) x += 1;
      const across = cell.attrs?.colspan ?? 1;
      const down = Math.min(cell.attrs?.rowspan ?? 1, rows.length - y);
      for (let dy = 0; dy < down; dy += 1) {
        for (let dx = 0; dx < across; dx += 1) grid[y + dy][x + dx] = null;
      }
      grid[y][x] = cellNode(writer, cell, across, down);
      x += across;
    }
    width = Math.max(width, x);
  });
  const body = grid.map((row) =>
    Array.from({ length: width }, (_, x) => (row[x] === undefined ? { text: "" } : row[x] === null ? {} : row[x])),
  );
  const headerRows = rows[0]?.content?.every((cell) => cell.type === "tableHeader") ? 1 : 0;
  return {
    table: { headerRows, widths: Array.from({ length: width }, () => "*"), body, dontBreakRows: false },
    layout: { hLineColor: () => "#d1d5db", vLineColor: () => "#d1d5db" },
    margin: [0, 0, 0, 8],
    fontSize: width > 6 ? 8 : 9.5,
  };
}

function cellNode(writer: Writer, cell: Cell, across: number, down: number): Node {
  const inner: Writer = { ...writer, width: (writer.width / Math.max(1, across)) - 8 };
  return {
    stack: blocks(inner, cell.content),
    ...(across > 1 && { colSpan: across }),
    ...(down > 1 && { rowSpan: down }),
    ...(cell.attrs?.color && { fillColor: LIGHT_COLORS[cell.attrs.color] }),
    ...(cell.type === "tableHeader" && { bold: true, fillColor: cell.attrs?.color ? LIGHT_COLORS[cell.attrs.color] : "#f3f4f6" }),
  };
}

/** A drawing as SVG in light colors, then its description and the pages it links to (D8, D10). */
function canvas(writer: Writer, node: Canvas): Node[] {
  const drawn = canvasSvg(node, { text: TEXT_COLORS, soft: LIGHT_COLORS }, writer.content.icons);
  const links = canvasOutline(node).shapes.flatMap((shape) => {
    const path = shape.pageId ? writer.content.links[shape.pageId] : undefined;
    return path ? [pageLink(writer, shape.pageId!, shape.name, path)] : [];
  });
  return [
    // Screen pixels to points.
    { svg: drawn.svg, width: Math.min(writer.width, drawn.width * 0.75), margin: [0, 4, 0, 4] },
    ...(node.attrs.description ? [paragraph(node.attrs.description, { italics: true })] : []),
    ...(links.length > 0
      ? [paragraph([{ text: "Linked pages: " }, ...links.flatMap((link, index) => (index > 0 ? [{ text: ", " }, link] : [link]))])]
      : []),
  ];
}

function media(writer: Writer, attrs: Extract<Block, { type: "media" }>["attrs"]): Node[] {
  const file = writer.content.files[fileKey(attrs)];
  const caption = attrs.caption ? [{ text: attrs.caption, italics: true, fontSize: 8.5, color: "#4b5563", alignment: attrs.align ?? "center", margin: [0, 0, 0, 8] }] : [];
  if (!file) return caption;
  const key = attrs.shown === "image" ? writer.context.image(file) : undefined;
  if (!key) {
    return [paragraph([{ text: "File: ", bold: true }, { text: file.name }]), ...caption];
  }
  const room = writer.width * ((attrs.width ?? 100) / 100);
  const natural = file.width ? file.width * 0.75 : room;
  return [
    {
      image: key,
      width: Math.min(room, natural),
      alignment: attrs.align ?? "center",
      margin: [0, 0, 0, caption.length > 0 ? 2 : 8],
    },
    ...caption,
  ];
}

const COLUMN_WIDTHS = {
  "1-1": ["50%", "50%"],
  "1-2": ["33.3%", "66.7%"],
  "2-1": ["66.7%", "33.3%"],
  "1-1-1": ["33.3%", "33.3%", "33.4%"],
} as const;

function block(writer: Writer, node: Block): Node[] {
  switch (node.type) {
    case "paragraph":
      return [paragraph(inlines(writer, node.content), { alignment: node.attrs?.textAlign ?? "left" })];
    case "heading":
      return [
        paragraph(inlines(writer, node.content), {
          fontSize: HEADING_SIZES[node.attrs.level],
          bold: true,
          alignment: node.attrs.textAlign ?? "left",
          margin: [0, 8, 0, 4],
        }),
      ];
    case "bulletList":
      return [{ ul: node.content.map((item) => ({ stack: blocks(writer, item.content) })), margin: [0, 0, 0, 4] }];
    case "orderedList":
      return [
        {
          ol: node.content.map((item) => ({ stack: blocks(writer, item.content) })),
          start: node.attrs?.start ?? 1,
          margin: [0, 0, 0, 4],
        },
      ];
    case "taskList":
      return [
        {
          ul: node.content.map((item) => {
            const [first, ...rest] = blocks(writer, item.content);
            const mark = item.attrs.checked ? "[x] " : "[  ] ";
            const lead = typeof first === "object" && Array.isArray(first.text) ? { ...first, text: [{ text: mark, font: "NotoSansMono" }, ...first.text] } : first;
            return { stack: [lead, ...rest] };
          }),
          type: "none",
          margin: [0, 0, 0, 4],
        },
      ];
    case "blockquote":
      return [boxed(blocks({ ...writer, width: writer.width - 18 }, node.content), { rule: "#9ca3af" })];
    case "codeBlock":
      return [code(node.content?.map(({ text }) => text).join("") ?? "")];
    case "horizontalRule":
      return [{ canvas: [{ type: "line", x1: 0, y1: 4, x2: writer.width, y2: 4, lineWidth: 0.5, lineColor: "#9ca3af" }], margin: [0, 2, 0, 10] }];
    case "panel":
      return [
        boxed(
          [{ text: PANELS[node.attrs.kind].label, bold: true, margin: [0, 0, 0, 4] }, ...blocks({ ...writer, width: writer.width - 18 }, node.content)],
          { fill: PANEL_COLORS[node.attrs.kind] },
        ),
      ];
    case "expand":
      return [
        ...(node.attrs.title ? [paragraph(node.attrs.title, { bold: true })] : []),
        { stack: blocks({ ...writer, width: writer.width - 12 }, node.content), margin: [12, 0, 0, 4] },
      ];
    case "columns": {
      const widths = COLUMN_WIDTHS[node.attrs.layout];
      return [
        {
          columns: node.content.map((column, index) => {
            const share = Number.parseFloat(widths[index] ?? "33.3") / 100;
            return { width: widths[index] ?? "*", stack: blocks({ ...writer, width: writer.width * share - 12 }, column.content) };
          }),
          columnGap: 12,
          margin: [0, 0, 0, 4],
        },
      ];
    }
    case "table":
      return [table(writer, node.content)];
    case "embed":
      return [paragraph([{ text: node.attrs.url, link: node.attrs.url, color: LINK, decoration: "underline" }])];
    case "diagram":
      return [
        ...(node.attrs.description ? [paragraph(node.attrs.description, { italics: true })] : []),
        code(node.attrs.code, "Diagram (Mermaid source)"),
      ];
    case "media":
      return media(writer, node.attrs);
    case "canvas":
      return canvas(writer, node);
    default: {
      const result = writer.content.macros[writer.macro];
      writer.macro += 1;
      return macro(writer, result, node.type === "tableOfContents" ? node.attrs.maxLevel : 3);
    }
  }
}

function blocks(writer: Writer, nodes: Block[]): Node[] {
  return nodes.flatMap((node) => block(writer, node));
}

function contentNodes(content: ExportedContent, context: PdfContext, width: number): Node[] {
  return blocks({ context, content, macro: 0, width }, content.content.content);
}

const dateOf = (date: Date) => date.toISOString().slice(0, 10);

function pageNodes(page: ExportedPage, context: PdfContext, options: { first: boolean; tree: boolean }): Node[] {
  return [
    {
      text: page.title,
      id: `page-${page.id}`,
      fontSize: 22,
      bold: true,
      margin: [0, 0, 0, 4],
      ...(!options.first && { pageBreak: "before" }),
      ...(options.tree && {
        tocItem: true,
        outline: true,
        ...(page.parentId && { outlineParentId: `page-${page.parentId}` }),
      }),
    },
    {
      text: `${page.spaceName} · Version ${page.number}, published ${dateOf(page.publishedAt)} by ${page.publishedBy}`,
      fontSize: 8.5,
      color: "#4b5563",
      margin: [0, 0, 0, 12],
    },
    ...contentNodes(page, context, context.width),
  ];
}

/** The whole document. Fonts are added when it is drawn. */
export function pdfDefinition(
  plan: ExportPlan,
  options: { paper: Paper; tree: boolean; context: Omit<PdfContext, "width">; images: Record<string, Buffer> },
): Record<string, unknown> {
  const width = PAPER_WIDTH[options.paper] - MARGIN * 2;
  const context = { ...options.context, width };
  const contents: Node[] = options.tree
    ? [{ toc: { title: { text: "Contents", fontSize: 18, bold: true, margin: [0, 0, 0, 12] } } }]
    : [];
  const pages = plan.pages.flatMap((page, index) =>
    pageNodes(page, context, { first: index === 0 && !options.tree, tree: options.tree }),
  );
  return {
    pageSize: options.paper,
    pageMargins: [MARGIN, MARGIN, MARGIN, MARGIN],
    info: { title: plan.pages[0]?.title ?? "Export", creator: "Auralith Knowledge Hub", producer: "Auralith Knowledge Hub" },
    defaultStyle: { font: "NotoSans", fontSize: 10, lineHeight: 1.2 },
    images: options.images,
    footer: (current: number, count: number) => ({
      text: `Exported ${dateOf(plan.exportedAt)} by ${plan.exportedBy} · ${current} of ${count}`,
      fontSize: 7.5,
      color: "#6b7280",
      alignment: "center",
      margin: [0, 20, 0, 0],
    }),
    content: [...contents, ...pages],
  };
}
