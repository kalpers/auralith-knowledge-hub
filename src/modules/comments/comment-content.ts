import { AppError } from "@/infrastructure/errors/app-error";
import { isSafeHref } from "@/modules/pages/content";

// What a comment may hold (D1). Checked on the server. Anything else is refused, never dropped.

export const COMMENT_SCHEMA_VERSION = 1;
export const MAX_COMMENT_TEXT = 10_000;
const MAX_COMMENT_BYTES = 64 * 1024;
const MAX_DEPTH = 20;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export type CommentMark =
  | { type: "bold" | "italic" | "strike" | "code" }
  | { type: "link"; attrs: { href: string } }
  | { type: "pageLink"; attrs: { pageId: string } };

export type CommentInline =
  | { type: "text"; text: string; marks?: CommentMark[] }
  | { type: "hardBreak" }
  | { type: "mention"; attrs: { userId: string } };

export type CommentBlock =
  | { type: "paragraph"; content?: CommentInline[] }
  | { type: "bulletList"; content: CommentListItem[] }
  | { type: "orderedList"; attrs?: { start: number }; content: CommentListItem[] }
  | { type: "codeBlock"; content?: { type: "text"; text: string }[] };

export type CommentListItem = { type: "listItem"; content: CommentBlock[] };
export type CommentBody = { type: "doc"; content: CommentBlock[] };

type Raw = Record<string, unknown>;

function refuse(): never {
  throw new AppError("validation_failed");
}

function object(value: unknown, keys: readonly string[]): Raw {
  if (typeof value !== "object" || value === null || Array.isArray(value)) refuse();
  const raw = value as Raw;
  for (const key of Object.keys(raw)) if (!keys.includes(key)) refuse();
  return raw;
}

/** Null attributes are the same as none, as the editor sends them. */
function noAttrs(value: unknown, keys: readonly string[] = []): void {
  if (value === undefined || value === null) return;
  const raw = object(value, ["type", "language", ...keys]);
  for (const [key, item] of Object.entries(raw)) if (!keys.includes(key) && item !== null) refuse();
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : refuse();
}

function plainText(value: unknown, counts: { text: number }): string {
  if (typeof value !== "string" || value === "") refuse();
  if (value.includes("\u0000") || !value.isWellFormed()) refuse();
  counts.text += value.length;
  if (counts.text > MAX_COMMENT_TEXT) refuse();
  return value;
}

function parseMark(value: unknown): CommentMark {
  const raw = object(value, ["type", "attrs"]);
  switch (raw.type) {
    case "bold":
    case "italic":
    case "strike":
    case "code":
      if (raw.attrs !== undefined && raw.attrs !== null) refuse();
      return { type: raw.type };
    case "link": {
      const { href } = object(raw.attrs, ["href"]);
      if (typeof href !== "string" || !isSafeHref(href)) refuse();
      return { type: "link", attrs: { href } };
    }
    case "pageLink": {
      const { pageId } = object(raw.attrs, ["pageId"]);
      if (typeof pageId !== "string" || !UUID.test(pageId)) refuse();
      return { type: "pageLink", attrs: { pageId } };
    }
    default:
      return refuse();
  }
}

function parseInline(value: unknown, counts: { text: number }): CommentInline {
  const raw = object(value, ["type", "text", "marks", "attrs"]);
  switch (raw.type) {
    case "hardBreak":
      if (raw.text !== undefined || raw.marks !== undefined) refuse();
      noAttrs(raw.attrs);
      return { type: "hardBreak" };
    case "mention": {
      if (raw.text !== undefined || raw.marks !== undefined) refuse();
      const { userId } = object(raw.attrs, ["userId"]);
      if (typeof userId !== "string" || !UUID.test(userId)) refuse();
      return { type: "mention", attrs: { userId } };
    }
    case "text": {
      if (raw.attrs !== undefined) refuse();
      const text = plainText(raw.text, counts);
      if (raw.marks === undefined) return { type: "text", text };
      const marks = list(raw.marks).map(parseMark);
      if (new Set(marks.map((mark) => mark.type)).size !== marks.length) refuse();
      if (marks.some((mark) => mark.type === "link") && marks.some((mark) => mark.type === "pageLink")) {
        refuse();
      }
      return marks.length === 0 ? { type: "text", text } : { type: "text", text, marks };
    }
    default:
      return refuse();
  }
}

function parseBlocks(value: unknown, depth: number, counts: { text: number }): CommentBlock[] {
  const items = list(value);
  if (items.length === 0 || depth > MAX_DEPTH) refuse();
  return items.map((item) => parseBlock(item, depth, counts));
}

function parseBlock(value: unknown, depth: number, counts: { text: number }): CommentBlock {
  const raw = object(value, ["type", "attrs", "content"]);
  switch (raw.type) {
    case "paragraph":
      noAttrs(raw.attrs);
      return raw.content === undefined
        ? { type: "paragraph" }
        : { type: "paragraph", content: list(raw.content).map((item) => parseInline(item, counts)) };
    case "bulletList":
    case "orderedList": {
      noAttrs(raw.attrs, raw.type === "orderedList" ? ["start"] : []);
      const start = (raw.attrs as Raw | null | undefined)?.start ?? 1;
      if (typeof start !== "number" || !Number.isInteger(start) || start < 0 || start > 1_000_000) {
        refuse();
      }
      const items = list(raw.content).map((item) => {
          const listItem = object(item, ["type", "content", "attrs"]);
          if (listItem.type !== "listItem") refuse();
          noAttrs(listItem.attrs);
          const content = parseBlocks(listItem.content, depth + 1, counts);
          if (content[0].type !== "paragraph") refuse();
          return { type: "listItem" as const, content };
      });
      if (raw.type === "bulletList") return { type: "bulletList", content: items };
      return { type: "orderedList", ...(start !== 1 && { attrs: { start } }), content: items };
    }
    case "codeBlock": {
      noAttrs(raw.attrs);
      if (raw.content === undefined) return { type: "codeBlock" };
      return {
        type: "codeBlock",
        content: list(raw.content).map((item) => {
          const part = object(item, ["type", "text"]);
          if (part.type !== "text") refuse();
          return { type: "text" as const, text: plainText(part.text, counts) };
        }),
      };
    }
    default:
      return refuse();
  }
}

/** Checks a comment. One with no text at all is refused. */
export function parseCommentBody(value: unknown): CommentBody {
  if (Buffer.byteLength(JSON.stringify(value) ?? "") > MAX_COMMENT_BYTES) refuse();
  const raw = object(value, ["type", "content"]);
  if (raw.type !== "doc") refuse();
  const counts = { text: 0 };
  const body: CommentBody = { type: "doc", content: parseBlocks(raw.content, 1, counts) };
  if (commentText(body) === "" && mentionedIn(body).length === 0) refuse();
  return body;
}

/** Reads a stored comment of any schema version. */
export function readCommentBody(value: unknown, schemaVersion: number): CommentBody {
  if (schemaVersion !== COMMENT_SCHEMA_VERSION) throw new Error("Unknown comment schema version");
  return parseCommentBody(value);
}

function visit(blocks: CommentBlock[], step: (node: CommentInline | CommentBlock) => void): void {
  for (const block of blocks) {
    step(block);
    if (block.type === "paragraph") block.content?.forEach(step);
    if (block.type === "bulletList" || block.type === "orderedList") {
      for (const item of block.content) visit(item.content, step);
    }
  }
}

/** Plain text, on one line, for a notice. Mentions are left out. */
export function commentText(body: CommentBody, max = MAX_COMMENT_TEXT): string {
  const parts: string[] = [];
  visit(body.content, (node) => {
    if (node.type === "text") parts.push(node.text);
    if (node.type === "hardBreak" || node.type === "paragraph" || node.type === "codeBlock") parts.push(" ");
    if (node.type === "codeBlock") parts.push(...(node.content ?? []).map((part) => part.text));
  });
  const text = parts.join("").replace(/[\p{C}\s]+/gu, " ").trim();
  return [...text].length > max ? `${[...text].slice(0, max - 1).join("")}…` : text;
}

/** Each person mentioned, once. */
export function mentionedIn(body: CommentBody): string[] {
  const found = new Set<string>();
  visit(body.content, (node) => {
    if (node.type === "mention") found.add(node.attrs.userId);
  });
  return [...found];
}

export function linkedPagesIn(body: CommentBody): string[] {
  const found = new Set<string>();
  visit(body.content, (node) => {
    if (node.type !== "text") return;
    for (const mark of node.marks ?? []) if (mark.type === "pageLink") found.add(mark.attrs.pageId);
  });
  return [...found];
}
