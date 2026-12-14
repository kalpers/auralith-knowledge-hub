import { fileKey } from "@/modules/files/file-views";
import { canvasMermaid, canvasOutline } from "@/modules/pages/canvas-export";
import { PANELS } from "@/modules/pages/content-options";
import type { Block, Canvas, Cell, Inline, Mark, Row } from "@/modules/pages/content";

import type { ExportedContent, ExportFile, ExportMacro, PageHref } from "./export-model";

// Page content as GitHub-flavored Markdown (D5). What Markdown can't hold is written as the
// nearest thing a reader would understand. Nothing is written as HTML.

export type MarkdownContext = {
  page: PageHref;
  /** Where a file of the export is, from this page. Undefined: not in the export. */
  file: (file: ExportFile) => string | undefined;
  /** A full address in the app, for things not in the export. */
  url: (path: string) => string;
};

const ESCAPED = /[\\`*_[\]<|~]/g;

/** Text that Markdown reads back as the same text. */
export function escapeText(text: string): string {
  return text
    .replace(ESCAPED, (sign) => `\\${sign}`)
    .replace(/&(?=#?\w+;)/g, "\\&")
    .replace(/^(\s*)([#>])/gm, "$1\\$2")
    .replace(/^(\s*)([-+=])/gm, "$1\\$2")
    .replace(/^(\s*\d+)([.)])(?=\s|$)/gm, "$1\\$2");
}

function codeSpan(text: string): string {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((match) => match[0].length));
  const fence = "`".repeat(longest + 1);
  const pad = text.startsWith("`") || text.endsWith("`") || /^\s.*\S|\S.*\s$/.test(text) ? " " : "";
  return `${fence}${pad}${text}${pad}${fence}`;
}

function destination(href: string): string {
  return /[\s()<>]/.test(href) ? `<${href.replace(/[<>]/g, encodeURIComponent)}>` : href;
}

type Writer = { context: MarkdownContext; content: ExportedContent; macro: number };

/** Each mark opens in this order, so the Markdown nests the same way each time. */
const ORDER = ["link", "bold", "italic", "strike"] as const;
type Open = { key: string; close: string };

function inlines(writer: Writer, nodes: Inline[] | undefined, inCell = false): string {
  let out = "";
  const open: Open[] = [];
  const wanted = (marks: Mark[] | undefined): Open[] => {
    const found: Open[] = [];
    for (const kind of ORDER) {
      if (kind === "link") {
        const href = linkOf(writer, marks);
        if (href) found.push({ key: `link:${href}`, close: `](${destination(href)})` });
      } else if (marks?.some(({ type }) => type === kind)) {
        found.push({ key: kind, close: kind === "bold" ? "**" : kind === "italic" ? "*" : "~~" });
      }
    }
    return found;
  };
  const openText = (item: Open) => (item.key.startsWith("link:") ? "[" : item.close);
  const moveTo = (target: Open[]) => {
    let shared = 0;
    while (shared < open.length && shared < target.length && open[shared].key === target[shared].key) shared += 1;
    while (open.length > shared) out += open.pop()!.close;
    for (const item of target.slice(shared)) {
      out += openText(item);
      open.push(item);
    }
  };
  for (const node of nodes ?? []) {
    if (node.type === "text") {
      const marks = node.marks;
      const code = marks?.some(({ type }) => type === "code");
      // Spaces at the ends would stop emphasis from being read, so they stay outside it.
      const [, before, middle, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(node.text)!;
      const text = inCell ? (value: string) => value.replace(/\n/g, " ") : (value: string) => value;
      if (middle === "") {
        moveTo([]);
        out += text(before + after);
        continue;
      }
      if (before) {
        moveTo([]);
        out += text(before);
      }
      moveTo(wanted(marks));
      // In a table, a pipe inside code would end the cell (GitHub reads \| there as a pipe).
      out += code ? codeSpan(text(middle)).replace(/\|/g, inCell ? "\\|" : "|") : escapeText(text(middle));
      if (after) {
        moveTo([]);
        out += text(after);
      }
    } else {
      moveTo([]);
      if (node.type === "hardBreak") out += inCell ? " " : "\\\n";
      else if (node.type === "mention") out += escapeText(`@${writer.content.people[node.attrs.userId] ?? "Someone"}`);
      else out += escapeText(`[${node.attrs.label}]`);
    }
  }
  moveTo([]);
  return out;
}

function linkOf(writer: Writer, marks: Mark[] | undefined): string | undefined {
  for (const mark of marks ?? []) {
    if (mark.type === "link") return mark.attrs.href;
    if (mark.type === "pageLink") {
      return writer.context.page(mark.attrs.pageId, writer.content.links[mark.attrs.pageId]);
    }
  }
  return undefined;
}

const indent = (text: string, by: string, first = by) =>
  text
    .split("\n")
    .map((line, index) => (index === 0 ? first + line : line === "" ? "" : by + line))
    .join("\n");

function listItem(writer: Writer, marker: string, content: Block[]): string {
  const body = blocks(writer, content);
  return indent(body, " ".repeat(marker.length), marker);
}

function pageLink(writer: Writer, id: string, title: string, path: string): string {
  const href = writer.context.page(id, path);
  return href ? `[${escapeText(title)}](${destination(href)})` : escapeText(title);
}

/** A drawing as Mermaid text, which loses positions, with links to the pages it names (D8, D10). */
function canvas(writer: Writer, node: Canvas): string {
  const links = canvasOutline(node).shapes.flatMap((shape) => {
    const path = shape.pageId ? writer.content.links[shape.pageId] : undefined;
    return path ? [pageLink(writer, shape.pageId!, shape.name, path)] : [];
  });
  return [
    node.attrs.description ? escapeText(node.attrs.description) : "",
    fenced(canvasMermaid(node), "mermaid"),
    links.length > 0 ? `Linked pages: ${links.join(", ")}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

function childList(writer: Writer, pages: { id: string; title: string; path: string; children?: unknown[] }[], depth = 0): string {
  return pages
    .map((page) => {
      const line = `${"  ".repeat(depth)}- ${pageLink(writer, page.id, page.title, page.path)}`;
      const below = (page.children ?? []) as typeof pages;
      return below.length > 0 ? `${line}\n${childList(writer, below, depth + 1)}` : line;
    })
    .join("\n");
}

function headings(nodes: Block[], maxLevel: number): { level: number; text: string }[] {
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

function macro(writer: Writer, result: ExportMacro | undefined, maxLevel = 3): string {
  if (!result) return "";
  switch (result.type) {
    case "tableOfContents": {
      const found = headings(writer.content.content.content, maxLevel);
      const top = Math.min(...found.map(({ level }) => level));
      return found.map(({ level, text }) => `${"  ".repeat(level - top)}- ${escapeText(text)}`).join("\n");
    }
    case "childPages":
      return childList(writer, result.pages);
    case "labelPages":
    case "recentPages":
      return childList(writer, result.pages);
    case "fileList":
      return result.files
        .map((file) => `- [${escapeText(file.name)}](${destination(writer.context.url(`/api/files/${file.fileId}/${file.number}?download`))})`)
        .join("\n");
    case "includePage":
      switch (result.state) {
        case "shown":
          return write(result.page, writer.context);
        case "link":
          return pageLink(writer, result.pageId, result.title, result.path);
        case "not-exported":
          return `*This included page isn't part of the export:* ${pageLink(writer, result.pageId, result.title, result.path)}`;
        default:
          return "";
      }
  }
}

/** A table as GitHub writes them: merged cells are repeated, and each cell is one line. */
function table(writer: Writer, rows: Row[]): string {
  const grid: (Cell | undefined)[][] = [];
  rows.forEach((row, y) => {
    grid[y] ??= [];
    let x = 0;
    for (const cell of row.content ?? []) {
      while (grid[y][x]) x += 1;
      const across = cell.attrs?.colspan ?? 1;
      const down = cell.attrs?.rowspan ?? 1;
      for (let dy = 0; dy < down && y + dy < rows.length; dy += 1) {
        grid[y + dy] ??= [];
        for (let dx = 0; dx < across; dx += 1) grid[y + dy][x + dx] = cell;
      }
      x += across;
    }
  });
  const width = Math.max(1, ...grid.map((row) => row.length));
  const text = (cell: Cell | undefined) =>
    cell
      ? cell.content
          .map((block) =>
            block.type === "paragraph" || block.type === "heading"
              ? inlines(writer, block.content, true)
              : block.type === "media"
                ? media(writer, block.attrs, true)
                : blocks(writer, [block]).replace(/\n+/g, " "),
          )
          .filter((part) => part !== "")
          .join(" ")
      : "";
  const line = (row: (Cell | undefined)[]) =>
    `| ${Array.from({ length: width }, (_, x) => text(row[x])).join(" | ")} |`;
  const [head = [], ...body] = grid;
  return [line(head), `|${" --- |".repeat(width)}`, ...body.map(line)].join("\n");
}

function media(writer: Writer, attrs: Extract<Block, { type: "media" }>["attrs"], inline = false): string {
  const file = writer.content.files[fileKey(attrs)];
  const href = file && writer.context.file(file);
  const caption = attrs.caption ? escapeText(attrs.caption) : "";
  if (!file || !href) return caption;
  const label = escapeText(attrs.alt || attrs.caption || file.name);
  const shown = attrs.shown === "image" ? `![${label}](${destination(href)})` : `[${escapeText(file.name)}](${destination(href)})`;
  return caption && !inline ? `${shown}\n\n*${caption}*` : shown;
}

function fenced(text: string, info: string): string {
  const longest = Math.max(2, ...[...text.matchAll(/^\s*(`{3,})/gm)].map((match) => match[1].length));
  const fence = "`".repeat(longest + 1);
  return `${fence}${info}\n${text}\n${fence}`;
}

function block(writer: Writer, node: Block): string {
  switch (node.type) {
    case "paragraph":
      return inlines(writer, node.content);
    case "heading":
      return `${"#".repeat(node.attrs.level)} ${inlines(writer, node.content)}`.trimEnd();
    case "bulletList":
      return node.content.map((item) => listItem(writer, "- ", item.content)).join("\n");
    case "orderedList":
      return node.content
        .map((item, index) => listItem(writer, `${(node.attrs?.start ?? 1) + index}. `, item.content))
        .join("\n");
    case "taskList":
      return node.content
        .map((item) => listItem(writer, `- [${item.attrs.checked ? "x" : " "}] `, item.content))
        .join("\n");
    case "blockquote":
      return indent(blocks(writer, node.content), "> ").replace(/^$/gm, ">");
    case "codeBlock":
      return fenced(node.content?.map(({ text }) => text).join("") ?? "", node.attrs?.language ?? "");
    case "horizontalRule":
      return "---";
    case "panel": {
      const inside = blocks(writer, node.content);
      return indent(`**${PANELS[node.attrs.kind].label}:**\n\n${inside}`, "> ").replace(/^$/gm, ">");
    }
    case "expand":
      return [node.attrs.title ? `**${escapeText(node.attrs.title)}**` : "", blocks(writer, node.content)]
        .filter(Boolean)
        .join("\n\n");
    case "columns":
      return node.content.map((column) => blocks(writer, column.content)).filter(Boolean).join("\n\n");
    case "table":
      return table(writer, node.content);
    case "embed":
      return `[${escapeText(node.attrs.url)}](${destination(node.attrs.url)})`;
    case "diagram":
      return [node.attrs.description ? escapeText(node.attrs.description) : "", fenced(node.attrs.code, "mermaid")]
        .filter(Boolean)
        .join("\n\n");
    case "media":
      return media(writer, node.attrs);
    case "canvas":
      return canvas(writer, node);
    default: {
      const result = writer.content.macros[writer.macro];
      writer.macro += 1;
      return macro(writer, result, node.type === "tableOfContents" ? node.attrs.maxLevel : undefined);
    }
  }
}

function blocks(writer: Writer, nodes: Block[]): string {
  return nodes
    .map((node) => block(writer, node))
    .filter((text) => text !== "")
    .join("\n\n");
}

function write(content: ExportedContent, context: MarkdownContext): string {
  return blocks({ context, content, macro: 0 }, content.content.content);
}

/** A page as a Markdown document, its title as the first heading (D15 reads it back). */
export function writeMarkdown(page: ExportedContent & { title: string }, context: MarkdownContext): string {
  const body = write(page, context);
  return `# ${escapeText(page.title)}\n${body ? `\n${body}\n` : ""}`;
}
