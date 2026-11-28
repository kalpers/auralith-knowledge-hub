import type * as Md from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";

import { isSafeHref, type Block, type Cell, type Inline, type Mark, type MediaAttrs } from "@/modules/pages/content";
import {
  isCodeLanguage,
  MAX_DIAGRAM,
  MAX_DIAGRAMS,
  MAX_MEDIA,
  MAX_TABLE_COLUMNS,
  MAX_TABLE_ROWS,
  type CodeLanguage,
} from "@/modules/pages/content-options";

// Markdown into page content (D13). Safe in the browser and on the server. Whatever comes out is
// still checked by parseContent before it is kept. HTML is never read: it stays as its text.

const ALIASES: Record<string, CodeLanguage> = {
  js: "javascript",
  jsx: "javascript",
  ts: "typescript",
  tsx: "typescript",
  py: "python",
  rb: "ruby",
  sh: "bash",
  zsh: "bash",
  yml: "yaml",
  html: "xml",
  "c++": "cpp",
  cs: "csharp",
  md: "markdown",
  rs: "rust",
};

export type MarkdownOptions = {
  /** A file the content may show, for an image or a link to a file. Undefined leaves it as a link or text. */
  file?: (url: string, alt: string, image: boolean) => MediaAttrs | undefined;
  /** A link to another page, for a relative link. Undefined leaves the text without a link. */
  page?: (url: string) => string | undefined;
};

/** Where a block is. Matches what the schema allows in each place. */
type Place = "top" | "simple" | "cell";

const WIDE: ReadonlySet<Place> = new Set(["top"]);
const MEDIA: ReadonlySet<Place> = new Set(["top", "cell"]);

class Reader {
  private media = 0;
  private diagrams = 0;
  /** Media found where it can't be, shown after the top-level block it was in. */
  private hoisted: Block[] = [];
  private readonly definitions = new Map<string, Md.Definition>();

  constructor(
    private readonly source: string,
    private readonly options: MarkdownOptions,
  ) {}

  read(root: Md.Root): Block[] {
    for (const node of root.children) {
      if (node.type === "definition") this.definitions.set(node.identifier, node);
    }
    const blocks: Block[] = [];
    for (const node of root.children) {
      blocks.push(...this.block(node, "top"));
      blocks.push(...this.hoisted);
      this.hoisted = [];
    }
    return blocks;
  }

  private original(node: Md.Node): string {
    const { start, end } = node.position ?? {};
    return start?.offset !== undefined && end?.offset !== undefined
      ? this.source.slice(start.offset, end.offset)
      : "";
  }

  private blocks(nodes: Md.Node[], place: Place): Block[] {
    return nodes.flatMap((node) => this.block(node as Md.RootContent, place));
  }

  private block(node: Md.RootContent, place: Place): Block[] {
    switch (node.type) {
      case "paragraph":
        return this.paragraph(node.children, place);
      case "heading": {
        const content = this.inlines(node.children);
        const level = Math.min(node.depth, 4) as 1 | 2 | 3 | 4;
        return [{ type: "heading", attrs: { level }, ...(content.length > 0 && { content }) }];
      }
      case "thematicBreak":
        return [{ type: "horizontalRule" }];
      case "blockquote": {
        const content = this.blocks(node.children, "simple");
        return [{ type: "blockquote", content: content.length > 0 ? content : [{ type: "paragraph" }] }];
      }
      case "list":
        return [this.list(node)];
      case "code":
        return [this.code(node, place)];
      case "html":
        return this.text(node.value);
      case "table":
        return WIDE.has(place) ? [this.table(node)] : this.tableAsText(node);
      case "footnoteDefinition": {
        const inside = this.blocks(node.children, "simple");
        const label: Block = { type: "paragraph", content: [{ type: "text", text: `[^${node.label ?? node.identifier}]:` }] };
        return [label, ...inside];
      }
      case "definition":
        return [];
      default:
        // Anything else is shown as what was written.
        return this.text(this.original(node));
    }
  }

  private text(value: string): Block[] {
    const trimmed = value.trim();
    return trimmed === "" ? [] : [{ type: "paragraph", content: [{ type: "text", text: trimmed }] }];
  }

  /** A paragraph, split around any images that become files. */
  private paragraph(children: Md.PhrasingContent[], place: Place): Block[] {
    const out: Block[] = [];
    let run: Md.PhrasingContent[] = [];
    const flush = () => {
      const content = this.inlines(run);
      if (content.length > 0) out.push({ type: "paragraph", content });
      run = [];
    };
    for (const child of children) {
      const media = this.mediaFor(child);
      if (!media) {
        run.push(child);
        continue;
      }
      flush();
      if (MEDIA.has(place)) out.push(media);
      else this.hoisted.push(media);
    }
    flush();
    return out.length > 0 || place === "top" ? out : [{ type: "paragraph" }];
  }

  private mediaFor(node: Md.PhrasingContent): Block | undefined {
    const file = this.options.file;
    if (!file || this.media >= MAX_MEDIA) return undefined;
    let found: MediaAttrs | undefined;
    if (node.type === "image" || node.type === "imageReference") {
      const url = node.type === "image" ? node.url : this.definitions.get(node.identifier)?.url;
      if (url !== undefined) found = file(url, node.alt ?? "", true);
    } else if (node.type === "link" && !isSafeHref(node.url) && this.options.page?.(node.url) === undefined) {
      // A link to a file of the import becomes the file itself.
      found = file(node.url, plainOf(node.children), false);
    }
    if (!found) return undefined;
    this.media += 1;
    return { type: "media", attrs: found };
  }

  private list(node: Md.List): Block {
    const tasks = node.children.length > 0 && node.children.every((item) => typeof item.checked === "boolean");
    const content = (item: Md.ListItem): Block[] => {
      const inside = this.blocks(item.children, "simple");
      // List items begin with a paragraph.
      return inside[0]?.type === "paragraph" ? inside : [{ type: "paragraph" }, ...inside];
    };
    if (tasks) {
      return {
        type: "taskList",
        content: node.children.map((item) => ({
          type: "taskItem",
          attrs: { checked: item.checked === true },
          content: content(item),
        })),
      };
    }
    const items = node.children.map((item) => ({ type: "listItem" as const, content: content(item) }));
    return node.ordered
      ? { type: "orderedList", attrs: { start: Math.min(Math.max(node.start ?? 1, 0), 1_000_000) }, content: items }
      : { type: "bulletList", content: items };
  }

  private code(node: Md.Code, place: Place): Block {
    const name = (node.lang ?? "").toLowerCase();
    if (name === "mermaid" && WIDE.has(place) && this.diagrams < MAX_DIAGRAMS && node.value.length <= MAX_DIAGRAM) {
      this.diagrams += 1;
      return { type: "diagram", attrs: { code: node.value, description: "" } };
    }
    const language = isCodeLanguage(name) ? name : ALIASES[name];
    return {
      type: "codeBlock",
      ...(language && { attrs: { language } }),
      ...(node.value && { content: [{ type: "text", text: node.value }] }),
    };
  }

  private table(node: Md.Table): Block {
    const rows = node.children.slice(0, MAX_TABLE_ROWS);
    const width = Math.min(Math.max(1, ...rows.map((row) => row.children.length)), MAX_TABLE_COLUMNS);
    return {
      type: "table",
      content: rows.map((row, index) => ({
        type: "tableRow",
        content: Array.from({ length: width }, (_, column): Cell => {
          const cell = row.children[column];
          const blocks = cell ? this.paragraph(cell.children, "cell") : [];
          return {
            type: index === 0 ? "tableHeader" : "tableCell",
            content: blocks.length > 0 ? blocks : [{ type: "paragraph" }],
          };
        }),
      })),
    };
  }

  /** Where a table can't be, each row becomes a line of text. */
  private tableAsText(node: Md.Table): Block[] {
    return node.children.flatMap((row): Block[] => {
      const cells = row.children.map((cell) => this.inlines(cell.children));
      const content: Inline[] = cells.flatMap((cell, index) =>
        index === 0 ? cell : [{ type: "text", text: " | " }, ...cell],
      );
      return content.length > 0 ? [{ type: "paragraph", content }] : [];
    });
  }

  private inlines(nodes: Md.PhrasingContent[], marks: Mark[] = []): Inline[] {
    const out: Inline[] = [];
    const add = (text: string, kept: Mark[]) => {
      const clean = text.replaceAll("\u0000", "");
      if (clean !== "") out.push({ type: "text", text: clean, ...(kept.length > 0 && { marks: kept }) });
    };
    const within = (children: Md.PhrasingContent[], mark: Mark) =>
      out.push(...this.inlines(children, marks.some(({ type }) => type === mark.type) ? marks : [...marks, mark]));
    for (const node of nodes) {
      switch (node.type) {
        case "text":
          add(node.value, marks);
          break;
        case "emphasis":
          within(node.children, { type: "italic" });
          break;
        case "strong":
          within(node.children, { type: "bold" });
          break;
        case "delete":
          within(node.children, { type: "strike" });
          break;
        case "inlineCode":
          add(node.value, marks.some(({ type }) => type === "code") ? marks : [...marks, { type: "code" }]);
          break;
        case "break":
          out.push({ type: "hardBreak" });
          break;
        case "link":
        case "linkReference": {
          const url = node.type === "link" ? node.url : this.definitions.get(node.identifier)?.url;
          const mark = url === undefined ? undefined : this.linkMark(url);
          if (mark && !marks.some(({ type }) => type === "link" || type === "pageLink")) within(node.children, mark);
          else if (mark || this.options.page) out.push(...this.inlines(node.children, marks));
          // In the editor, an address that isn't allowed stays as it was written. An import keeps
          // only the link's text (D16).
          else add(node.type === "link" ? this.original(node) : plainOf(node.children), marks);
          break;
        }
        case "image":
        case "imageReference": {
          const url = node.type === "image" ? node.url : this.definitions.get(node.identifier)?.url;
          const alt = node.alt || url || "";
          if (url !== undefined && isSafeHref(url) && !marks.some(({ type }) => type === "link")) {
            add(alt, [...marks, { type: "link", attrs: { href: url } }]);
          } else add(alt, marks);
          break;
        }
        case "footnoteReference":
          add(`[^${node.label ?? node.identifier}]`, marks);
          break;
        case "html":
          add(node.value, marks);
          break;
        default:
          add(this.original(node), marks);
      }
    }
    return out;
  }

  private linkMark(url: string): Mark | undefined {
    if (isSafeHref(url)) return { type: "link", attrs: { href: url } };
    const pageId = this.options.page?.(url);
    return pageId ? { type: "pageLink", attrs: { pageId } } : undefined;
  }
}

function plainOf(nodes: Md.PhrasingContent[]): string {
  return nodes
    .map((node) => ("value" in node ? node.value : "children" in node ? plainOf(node.children as Md.PhrasingContent[]) : ""))
    .join("");
}

function parse(source: string): Md.Root {
  return fromMarkdown(source, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] });
}

const normalize = (source: string) => source.replace(/^﻿/, "").replace(/\r\n?/g, "\n").replaceAll("\u0000", "");

/** Markdown as blocks, as the editor inserts it. */
export function markdownToBlocks(source: string, options: MarkdownOptions = {}): Block[] {
  const text = normalize(source);
  return new Reader(text, options).read(parse(text));
}

const FRONT_MATTER = /^---\n([\s\S]*?)\n(?:---|\.\.\.)\n?/;

/**
 * A whole document, as imported (D15): YAML front matter is removed, and only its title is kept.
 * A level 1 heading at the very top is the title if front matter gave none, and is removed.
 */
export function readMarkdownDocument(
  source: string,
  options: MarkdownOptions = {},
): { title?: string; blocks: Block[] } {
  let text = normalize(source);
  let title: string | undefined;
  const front = FRONT_MATTER.exec(text);
  if (front) {
    text = text.slice(front[0].length);
    const line = /^title:\s*(.+?)\s*$/m.exec(front[1]);
    if (line) title = line[1].replace(/^(["'])(.*)\1$/, "$2").trim() || undefined;
  }
  const root = parse(text);
  const first = root.children[0];
  if (!title && first?.type === "heading" && first.depth === 1) {
    const heading = plainOf(first.children).trim();
    if (heading !== "") {
      title = heading;
      root.children.shift();
    }
  }
  return { title, blocks: new Reader(text, options).read(root) };
}
