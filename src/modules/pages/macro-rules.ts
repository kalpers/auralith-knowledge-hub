import { MACRO_NAMES, MACRO_TYPES } from "./content-options";
import { visitContent, type Block, type Inline, type Macro, type PageContent } from "./content";

// Rules for macros that need no database. Safe in the browser.

export type Heading = { node: Block; level: number; text: string; id: string };

function inlineText(nodes: Inline[] | undefined): string {
  return (nodes ?? [])
    .map((node) => (node.type === "text" ? node.text : node.type === "status" ? node.attrs.label : " "))
    .join("")
    .replace(/\s+/gu, " ")
    .trim();
}

/** An anchor made from a heading's text, in any language. */
export function anchorOf(text: string): string {
  const base = text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return `h-${base || "section"}`;
}

/**
 * The headings of content in order, each with an anchor, numbered when repeated (D5). Headings in
 * expand sections and columns count too. Those inside included pages aren't in this content.
 */
export function headingsOf(content: PageContent, prefix = ""): Heading[] {
  const found: Heading[] = [];
  const used = new Map<string, number>();
  const step = (nodes: readonly { type: string; content?: unknown }[]) => {
    for (const node of nodes) {
      if (node.type === "heading") {
        const heading = node as Extract<Block, { type: "heading" }>;
        const text = inlineText(heading.content);
        const base = `${prefix}${anchorOf(text)}`;
        const count = (used.get(base) ?? 0) + 1;
        used.set(base, count);
        found.push({
          node: heading,
          level: heading.attrs.level,
          text,
          id: count === 1 ? base : `${base}-${count}`,
        });
      } else if (Array.isArray(node.content)) {
        step(node.content as { type: string; content?: unknown }[]);
      }
    }
  };
  step(content.content);
  return found;
}

export function hasMacros(content: PageContent): boolean {
  let found = false;
  visitContent(content, (node) => {
    if ((MACRO_TYPES as readonly string[]).includes(node.type)) found = true;
  });
  return found;
}

const plural =(count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** A macro's settings in words, as editors and comparisons show it (D4, D11). */
export function macroSummary(macro: Macro, includedTitle?: string): string {
  const name = MACRO_NAMES[macro.type];
  const where = (scope: "space" | "all") => (scope === "space" ? "this space" : "all spaces");
  switch (macro.type) {
    case "tableOfContents":
      return `${name}: headings to level ${macro.attrs.maxLevel}`;
    case "childPages":
      return `${name}: ${plural(macro.attrs.depth, "level")}`;
    case "includePage":
      if (!macro.attrs.pageId) return `${name}: no page chosen`;
      return `${name}: ${includedTitle ?? "a chosen page"}`;
    case "labelPages":
      return macro.attrs.labels.length === 0
        ? `${name}: no labels chosen`
        : `${name}: ${macro.attrs.labels.join(", ")}, in ${where(macro.attrs.scope)}, up to ${macro.attrs.limit}`;
    case "recentPages":
      return `${name}: in ${where(macro.attrs.scope)}, up to ${macro.attrs.limit}`;
    case "fileList":
      return `${name}: this page's files`;
  }
}
