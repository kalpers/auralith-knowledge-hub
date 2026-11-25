// Schema version 1, kept as it was so content published with it stays readable. Never changed.

import { AppError } from "@/infrastructure/errors/app-error";

const MAX_DEPTH = 100;

type Mark =
  | { type: "bold" | "italic" | "underline" | "strike" | "code" }
  | { type: "link"; attrs: { href: string } }
  | { type: "pageLink"; attrs: { pageId: string } };

type Inline = { type: "text"; text: string; marks?: Mark[] } | { type: "hardBreak" };

type Block =
  | { type: "paragraph"; content?: Inline[] }
  | { type: "heading"; attrs: { level: 1 | 2 | 3 | 4 }; content?: Inline[] }
  | { type: "bulletList"; content: ListItem[] }
  | { type: "orderedList"; attrs?: { start: number }; content: ListItem[] }
  | { type: "blockquote"; content: Block[] }
  | { type: "horizontalRule" };

type ListItem = { type: "listItem"; content: Block[] };
export type PageContentV1 = { type: "doc"; content: Block[] };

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

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : refuse();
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

function parseInline(value: unknown): Inline {
  const raw = object(value, ["type", "text", "marks"]);
  if (raw.type === "hardBreak") {
    // Marks on a line break have no effect.
    if (raw.text !== undefined) refuse();
    return { type: "hardBreak" };
  }
  if (raw.type !== "text" || typeof raw.text !== "string" || raw.text === "") refuse();
  // PostgreSQL can't store this character in JSON.
  if (raw.text.includes("\u0000") || !raw.text.isWellFormed()) refuse();
  if (raw.marks === undefined) return { type: "text", text: raw.text };

  const marks = list(raw.marks).map(parseMark);
  if (new Set(marks.map((mark) => mark.type)).size !== marks.length) refuse();
  return { type: "text", text: raw.text, marks };
}

function parseInlines(value: unknown): { content?: Inline[] } {
  return value === undefined ? {} : { content: list(value).map(parseInline) };
}

function parseBlocks(value: unknown, depth: number): Block[] {
  const items = list(value);
  if (items.length === 0 || depth > MAX_DEPTH) refuse();
  return items.map((item) => parseBlock(item, depth));
}

function parseListItems(value: unknown, depth: number): ListItem[] {
  const items = list(value);
  if (items.length === 0) refuse();
  return items.map((item) => {
    const raw = object(item, ["type", "content"]);
    if (raw.type !== "listItem") refuse();
    const content = parseBlocks(raw.content, depth + 1);
    if (content[0].type !== "paragraph") refuse();
    return { type: "listItem", content };
  });
}

function parseBlock(value: unknown, depth: number): Block {
  const raw = object(value, ["type", "attrs", "content"]);
  switch (raw.type) {
    case "paragraph":
      if (raw.attrs !== undefined) refuse();
      return { type: "paragraph", ...parseInlines(raw.content) };
    case "heading": {
      const { level } = object(raw.attrs, ["level"]);
      if (level !== 1 && level !== 2 && level !== 3 && level !== 4) refuse();
      return { type: "heading", attrs: { level }, ...parseInlines(raw.content) };
    }
    case "bulletList":
      if (raw.attrs !== undefined) refuse();
      return { type: "bulletList", content: parseListItems(raw.content, depth + 1) };
    case "orderedList": {
      // The editor also sends the list's style, which is always the default here.
      const attrs = object(raw.attrs ?? {}, ["start", "type"]);
      const start = attrs.start ?? 1;
      if (typeof start !== "number" || !Number.isInteger(start)) refuse();
      if (start < 0 || start > 1_000_000 || (attrs.type ?? null) !== null) refuse();
      return {
        type: "orderedList",
        attrs: { start },
        content: parseListItems(raw.content, depth + 1),
      };
    }
    case "blockquote":
      if (raw.attrs !== undefined) refuse();
      return { type: "blockquote", content: parseBlocks(raw.content, depth + 1) };
    case "horizontalRule":
      if (raw.attrs !== undefined || raw.content !== undefined) refuse();
      return { type: "horizontalRule" };
    default:
      return refuse();
  }
}

/** Checks content against the schema. Anything it doesn't know is refused, never dropped. */
export function parseContentV1(value: unknown): PageContentV1 {
  const raw = object(value, ["type", "content"]);
  if (raw.type !== "doc") refuse();
  return { type: "doc", content: parseBlocks(raw.content, 1) };
}

