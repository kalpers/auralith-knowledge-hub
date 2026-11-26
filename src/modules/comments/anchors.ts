import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

import type { Block, ContentNode, Inline, PageContent } from "@/modules/pages/content";

// Where inline comments are in content. Safe to use in the browser and on the server.
//
// Text blocks (paragraphs and headings) are numbered in document order. A place in one is counted
// as ProseMirror counts it: each character of text is one, and each other inline node is one. The
// reader's page and the editor count the same way, so an anchor found in one is found in the other.

export const MAX_QUOTE = 500;

/** Stands for a person or status in a block's text. */
export const ATOM = "￼";

export type Textblock = Extract<Block, { type: "paragraph" | "heading" }>;
export type VersionAnchor = { block: number; from: number; to: number };

/** As `visitContent` in content.ts, which the browser needn't load. */
function visitContent(content: PageContent, visit: (node: ContentNode) => void): void {
  const step = (node: ContentNode) => {
    visit(node);
    if ("content" in node) (node.content as ContentNode[] | undefined)?.forEach(step);
  };
  content.content.forEach(step);
}

export function textblocks(content: PageContent): Textblock[] {
  const found: Textblock[] = [];
  visitContent(content, (node) => {
    if (node.type === "paragraph" || node.type === "heading") found.push(node);
  });
  return found;
}

const lengthOf = (node: Inline) => (node.type === "text" ? node.text.length : 1);

/** The block's text, one character for each place. */
export function blockText(block: Textblock): string {
  return (block.content ?? [])
    .map((node) =>
      node.type === "text" ? node.text : node.type === "hardBreak" ? "\n" : ATOM,
    )
    .join("");
}

/** Text as people read it: one line, without the stand-ins. */
export function readable(text: string): string {
  return text
    .replaceAll(ATOM, "")
    .replace(/[\p{C}\s]+/gu, " ")
    .trim()
    .slice(0, MAX_QUOTE);
}

/** Whether the anchor covers some text in the block. */
export function isAnchorIn(content: PageContent, anchor: VersionAnchor): boolean {
  const block = textblocks(content)[anchor.block];
  if (!block || anchor.from < 0 || anchor.to <= anchor.from) return false;
  const text = blockText(block);
  return anchor.to <= text.length && readable(text.slice(anchor.from, anchor.to)) !== "";
}

export function quoteAt(content: PageContent, anchor: VersionAnchor): string {
  const block = textblocks(content)[anchor.block];
  return block ? readable(blockText(block).slice(anchor.from, anchor.to)) : "";
}

/** The threads that comment marks name, each with the text under its marks, in order. */
export function markedThreads(content: PageContent): Map<string, string> {
  const pieces = new Map<string, string[]>();
  for (const block of textblocks(content)) {
    const inBlock = new Map<string, string>();
    for (const node of block.content ?? []) {
      if (node.type !== "text") continue;
      for (const mark of node.marks ?? []) {
        if (mark.type !== "comment") continue;
        const { threadId } = mark.attrs;
        inBlock.set(threadId, (inBlock.get(threadId) ?? "") + node.text);
      }
    }
    for (const [threadId, text] of inBlock) {
      pieces.set(threadId, [...(pieces.get(threadId) ?? []), text]);
    }
  }
  return new Map(
    [...pieces].map(([threadId, texts]) => [threadId, readable(texts.join(" "))]),
  );
}

/** A copy without comment marks, as for a copied page or comparing versions. */
export function withoutCommentMarks(content: PageContent): PageContent {
  const copy = structuredClone(content);
  visitContent(copy, (node) => {
    if (node.type !== "text" || !node.marks) return;
    node.marks = node.marks.filter((mark) => mark.type !== "comment");
    if (node.marks.length === 0) delete node.marks;
  });
  // Text a mark split joins up again, so the same text compares equal.
  for (const block of textblocks(copy)) {
    if (!block.content) continue;
    const joined: Inline[] = [];
    for (const node of block.content) {
      const last = joined.at(-1);
      if (
        last?.type === "text" &&
        node.type === "text" &&
        JSON.stringify(last.marks ?? []) === JSON.stringify(node.marks ?? [])
      ) {
        joined[joined.length - 1] = { ...last, text: last.text + node.text };
      } else {
        joined.push(node);
      }
    }
    block.content = joined;
  }
  return copy;
}

/**
 * A copy with comment marks added for anchors, so threads started on this version show as if
 * marked. Only text takes marks. Inline code keeps none, as in the editor.
 */
export function withAnchors(
  content: PageContent,
  anchors: (VersionAnchor & { threadId: string })[],
): PageContent {
  if (anchors.length === 0) return content;
  const copy = structuredClone(content);
  const blocks = textblocks(copy);
  for (const anchor of anchors) {
    const block = blocks[anchor.block];
    if (!block?.content) continue;
    let at = 0;
    const next: Inline[] = [];
    for (const node of block.content) {
      const start = at;
      const end = at + lengthOf(node);
      at = end;
      const from = Math.max(start, anchor.from);
      const to = Math.min(end, anchor.to);
      const code = node.type === "text" && node.marks?.some((mark) => mark.type === "code");
      if (node.type !== "text" || from >= to || code) {
        next.push(node);
        continue;
      }
      const has = node.marks?.some(
        (mark) => mark.type === "comment" && mark.attrs.threadId === anchor.threadId,
      );
      const marked = has
        ? node.marks
        : [...(node.marks ?? []), { type: "comment" as const, attrs: { threadId: anchor.threadId } }];
      const parts: [string, boolean][] = [
        [node.text.slice(0, from - start), false],
        [node.text.slice(from - start, to - start), true],
        [node.text.slice(to - start), false],
      ];
      for (const [text, inside] of parts) {
        if (text === "") continue;
        const marks = inside ? marked : node.marks;
        next.push({ type: "text", text, ...(marks?.length && { marks }) });
      }
    }
    block.content = next;
  }
  return copy;
}

/**
 * Where a reader's thread goes in the draft, given each text block's position and text: the same
 * block if its text is unchanged, or the one block that still has that text, or where the quoted
 * text appears only once. Otherwise nowhere, and the thread becomes detached when next published.
 */
export function findAnchor(
  blocks: { pos: number; text: string }[],
  anchor: VersionAnchor & { text: string },
): { from: number; to: number } | undefined {
  const piece = anchor.text.slice(anchor.from, anchor.to);
  if (piece === "") return undefined;
  const at = (block: { pos: number }, from: number) => ({
    from: block.pos + 1 + from,
    to: block.pos + 1 + from + piece.length,
  });
  const same = blocks[anchor.block];
  if (same?.text === anchor.text) return at(same, anchor.from);
  const moved = blocks.filter(({ text }) => text === anchor.text);
  if (moved.length === 1) return at(moved[0], anchor.from);
  const holding = blocks.filter(({ text }) => text.split(piece).length === 2);
  if (holding.length === 1) return at(holding[0], holding[0].text.indexOf(piece));
  return undefined;
}

/** The editor's text blocks, counted as `blockText` counts them, with where each starts. */
export function editorBlocks(doc: ProseMirrorNode): { pos: number; text: string }[] {
  const blocks: { pos: number; text: string }[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== "paragraph" && node.type.name !== "heading") return true;
    let text = "";
    node.forEach((child) => {
      text += child.isText ? (child.text ?? "") : child.type.name === "hardBreak" ? "\n" : ATOM;
    });
    blocks.push({ pos, text });
    return true;
  });
  return blocks;
}
