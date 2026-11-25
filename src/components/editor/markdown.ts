import { isSafeHref, type Block, type Inline, type ListItem, type Mark, type Task } from "@/modules/pages/content";
import { isCodeLanguage, type CodeLanguage } from "@/modules/pages/content-options";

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

const INLINE =
  /(`+)([^`]+)\1|\[([^\]\n]+)\]\((\S+?)\)|(\*\*|__)(?=\S)(.+?)(?<=\S)\5(?![*_])|~~(?=\S)(.+?)(?<=\S)~~|(?<![\w*_])([*_])(?=\S)(.+?)(?<=\S)\8(?![\w*_])/;

function inline(text: string, marks: Mark[] = []): Inline[] {
  const plain = (value: string): Inline[] =>
    value === "" ? [] : [{ type: "text", text: value, ...(marks.length > 0 && { marks }) }];
  const match = INLINE.exec(text);
  if (!match) return plain(text);
  const before = plain(text.slice(0, match.index));
  const after = inline(text.slice(match.index + match[0].length), marks);
  const within = (value: string, mark: Mark) =>
    marks.some(({ type }) => type === mark.type) ? inline(value, marks) : inline(value, [...marks, mark]);
  let middle: Inline[];
  if (match[2] !== undefined) middle = [{ type: "text", text: match[2], marks: [{ type: "code" }] }];
  else if (match[3] !== undefined) {
    middle = isSafeHref(match[4])
      ? within(match[3], { type: "link", attrs: { href: match[4] } })
      : plain(match[0]);
  } else if (match[6] !== undefined) middle = within(match[6], { type: "bold" });
  else if (match[7] !== undefined) middle = within(match[7], { type: "strike" });
  else middle = within(match[9], { type: "italic" });
  return [...before, ...middle, ...after];
}

function paragraph(text: string): Block {
  const content = inline(text);
  return content.length > 0 ? { type: "paragraph", content } : { type: "paragraph" };
}

const ITEM = /^(\s*)([-*+]|\d{1,6}[.)])\s+(?:\[([ xX])\]\s+)?(.*)$/;

/** Reads a list and anything indented under its items. */
function readList(lines: string[], start: number): { block: Block; next: number } {
  const first = ITEM.exec(lines[start])!;
  const indent = first[1].length;
  const kind = first[3] !== undefined ? "task" : /\d/.test(first[2]) ? "ordered" : "bullet";
  const items: { text: string; checked: boolean; children: Block[] }[] = [];
  let at = start;
  while (at < lines.length) {
    const match = ITEM.exec(lines[at]);
    if (match && match[1].length > indent && items.length > 0) {
      const nested = readList(lines, at);
      items[items.length - 1].children.push(nested.block);
      at = nested.next;
      continue;
    }
    const itemKind = match && (match[3] !== undefined ? "task" : /\d/.test(match[2]) ? "ordered" : "bullet");
    if (!match || match[1].length < indent || itemKind !== kind) break;
    items.push({ text: match[4], checked: /x/i.test(match[3] ?? ""), children: [] });
    at += 1;
  }
  const content = (item: (typeof items)[number]): Block[] => [paragraph(item.text), ...item.children];
  const block: Block =
    kind === "task"
      ? {
          type: "taskList",
          content: items.map(
            (item): Task => ({ type: "taskItem", attrs: { checked: item.checked }, content: content(item) }),
          ),
        }
      : kind === "ordered"
        ? {
            type: "orderedList",
            attrs: { start: Number.parseInt(first[2], 10) },
            content: items.map((item): ListItem => ({ type: "listItem", content: content(item) })),
          }
        : {
            type: "bulletList",
            content: items.map((item): ListItem => ({ type: "listItem", content: content(item) })),
          };
  return { block, next: at };
}

const cellsOf = (line: string) =>
  line.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim());
const isRule = (line: string | undefined) =>
  line !== undefined && line.includes("-") && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(line);

/** The common parts of Markdown. Anything else stays as text, and HTML is never read. */
export function markdownToBlocks(source: string, nested = false): Block[] {
  const lines = source.replace(/\r\n?/g, "\n").replaceAll("\u0000", "").split("\n");
  const blocks: Block[] = [];
  let at = 0;
  while (at < lines.length) {
    const line = lines[at];
    const fence = /^\s*(```|~~~)\s*([\w+#-]*)/.exec(line);
    const heading = /^(#{1,6})\s+(.*?)\s*#*$/.exec(line);
    if (line.trim() === "") {
      at += 1;
    } else if (fence) {
      const end = lines.findIndex((text, index) => index > at && text.trim() === fence[1]);
      const text = lines.slice(at + 1, end === -1 ? undefined : end).join("\n");
      const name = fence[2].toLowerCase();
      const language = isCodeLanguage(name) ? name : ALIASES[name];
      blocks.push({
        type: "codeBlock",
        ...(language && { attrs: { language } }),
        ...(text && { content: [{ type: "text", text }] }),
      });
      at = end === -1 ? lines.length : end + 1;
    } else if (heading) {
      const level = Math.min(heading[1].length, 4) as 1 | 2 | 3 | 4;
      const content = inline(heading[2]);
      blocks.push({ type: "heading", attrs: { level }, ...(content.length > 0 && { content }) });
      at += 1;
    } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      blocks.push({ type: "horizontalRule" });
      at += 1;
    } else if (ITEM.test(line)) {
      const { block, next } = readList(lines, at);
      blocks.push(block);
      at = next;
    } else if (/^\s*>/.test(line)) {
      const quoted: string[] = [];
      for (; at < lines.length && /^\s*>/.test(lines[at]); at += 1) {
        quoted.push(lines[at].replace(/^\s*>\s?/, ""));
      }
      // Nothing wide fits in a quote, and quotes aren't read inside quotes.
      const inside = nested ? quoted.map(paragraph) : markdownToBlocks(quoted.join("\n"), true);
      blocks.push({ type: "blockquote", content: inside.length > 0 ? inside : [paragraph("")] });
    } else if (!nested && line.includes("|") && isRule(lines[at + 1])) {
      const width = Math.min(cellsOf(line).length, 50);
      const row = (cells: string[], type: "tableHeader" | "tableCell") => ({
        type: "tableRow" as const,
        content: Array.from({ length: width }, (_, index) => ({
          type,
          content: [paragraph(cells[index] ?? "")],
        })),
      });
      const rows = [row(cellsOf(line), "tableHeader")];
      for (at += 2; at < lines.length && lines[at].includes("|") && rows.length < 1000; at += 1) {
        rows.push(row(cellsOf(lines[at]), "tableCell"));
      }
      blocks.push({ type: "table", content: rows });
    } else {
      const text: string[] = [];
      for (; at < lines.length; at += 1) {
        const next = lines[at];
        if (next.trim() === "" || (text.length > 0 && /^\s*(#{1,6}\s|>|```|~~~)/.test(next))) break;
        if (text.length > 0 && ITEM.test(next)) break;
        text.push(next.trim());
      }
      blocks.push(paragraph(text.join(" ")));
    }
  }
  return blocks;
}
