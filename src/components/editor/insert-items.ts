import type { Editor } from "@tiptap/core";

import {
  MACRO_NAMES,
  MACRO_TYPES,
  PANEL_KINDS,
  PANELS,
  type MacroType,
} from "@/modules/pages/content-options";

import { STARTERS, starterCanvas } from "../canvas/canvas-starters";
import { columnsContent, insertBlock, mayInsert } from "./commands";
import { CHOOSE_FILES } from "./media";

export type InsertItem = {
  label: string;
  keywords: string;
  /** Also on phones. */
  basic?: boolean;
  /** Not offered where this can't be put. */
  node?: string;
  run: (editor: Editor) => void;
};

const paragraph = { type: "paragraph" };

/** Declared before the list, which reads it as the module loads. */
const MACRO_KEYWORDS: Record<MacroType, string> = {
  tableOfContents: "toc headings contents outline",
  childPages: "children below subpages tree",
  includePage: "embed reuse another page excerpt",
  labelPages: "tags labelled list",
  recentPages: "recent latest changes updated",
  fileList: "attachments files downloads",
};

/** Everything the slash menu and the Insert list hold. Only what works today. */
export const INSERT_ITEMS: InsertItem[] = [
  {
    label: "Text",
    keywords: "paragraph plain",
    basic: true,
    run: (editor) => editor.chain().focus().setParagraph().run(),
  },
  ...([1, 2, 3, 4] as const).map((level) => ({
    label: `Heading ${level}`,
    keywords: `h${level} title`,
    basic: true,
    run: (editor: Editor) => editor.chain().focus().setHeading({ level }).run(),
  })),
  {
    label: "Bullet list",
    keywords: "unordered points",
    basic: true,
    run: (editor) => editor.chain().focus().toggleBulletList().run(),
  },
  {
    label: "Numbered list",
    keywords: "ordered",
    basic: true,
    run: (editor) => editor.chain().focus().toggleOrderedList().run(),
  },
  {
    label: "Task list",
    keywords: "todo checkbox action",
    basic: true,
    run: (editor) => editor.chain().focus().toggleTaskList().run(),
  },
  {
    label: "Quote",
    keywords: "blockquote",
    run: (editor) => editor.chain().focus().toggleBlockquote().run(),
  },
  {
    label: "Code block",
    keywords: "source program",
    run: (editor) => editor.chain().focus().toggleCodeBlock().run(),
  },
  {
    label: "Divider",
    keywords: "line rule horizontal",
    run: (editor) => editor.chain().focus().setHorizontalRule().run(),
  },
  {
    label: "Table",
    keywords: "grid rows columns",
    node: "table",
    run: (editor) =>
      insertBlock(editor, {
        type: "table",
        content: [0, 1, 2].map((row) => ({
          type: "tableRow",
          content: [0, 1, 2].map(() => ({
            type: row === 0 ? "tableHeader" : "tableCell",
            content: [paragraph],
          })),
        })),
      }),
  },
  ...PANEL_KINDS.map((kind) => ({
    label: `${PANELS[kind].label} panel`,
    keywords: `${kind} note box callout`,
    node: "panel",
    run: (editor: Editor) =>
      insertBlock(editor, { type: "panel", attrs: { kind }, content: [paragraph] }),
  })),
  {
    label: "Expand",
    keywords: "collapse hide details section",
    node: "expand",
    run: (editor) => insertBlock(editor, { type: "expand", attrs: { title: "" }, content: [paragraph] }),
  },
  {
    label: "Two columns",
    keywords: "layout side",
    node: "columns",
    run: (editor) => insertBlock(editor, columnsContent("1-1")),
  },
  {
    label: "Three columns",
    keywords: "layout side",
    node: "columns",
    run: (editor) => insertBlock(editor, columnsContent("1-1-1")),
  },
  {
    label: "Status label",
    keywords: "lozenge tag progress",
    run: (editor) => {
      editor
        .chain()
        .focus()
        .insertContent({ type: "status", attrs: { label: "Status", color: "gray" } })
        .command(({ tr, commands }) => commands.setNodeSelection(tr.selection.from - 1))
        .run();
    },
  },
  {
    label: "Image, video or file",
    keywords: "picture photo upload attachment media",
    node: "media",
    run: (editor) => void editor.view.dom.dispatchEvent(new Event(CHOOSE_FILES)),
  },
  {
    label: "Embed",
    keywords: "video youtube website frame",
    node: "embed",
    run: (editor) => insertBlock(editor, { type: "embed", attrs: { url: "https://example.com/" } }),
  },
  {
    label: "Diagram",
    keywords: "mermaid flowchart chart",
    node: "diagram",
    run: (editor) =>
      insertBlock(editor, {
        type: "diagram",
        attrs: { code: "flowchart LR\n  Start --> Finish", description: "" },
      }),
  },
  // Drawn diagrams (3.12, D12).
  ...STARTERS.map(
    ({ starter, label, keywords }): InsertItem => ({
      label,
      keywords,
      node: "canvas",
      run: (editor) => insertBlock(editor, starterCanvas(starter)),
    }),
  ),
  ...MACRO_TYPES.map(
    (type): InsertItem => ({
      label: MACRO_NAMES[type],
      keywords: `macro ${MACRO_KEYWORDS[type]}`,
      node: type,
      run: (editor) => insertBlock(editor, { type }),
    }),
  ),
];

export function insertItemsFor(editor: Editor, query = ""): InsertItem[] {
  const small = window.matchMedia("(max-width: 639px)").matches;
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  // Files belong to a page, so a template's editor has no media (D16).
  const files = editor.extensionManager.extensions.some(({ name }) => name === "mediaBlocks");
  return INSERT_ITEMS.filter(
    (item) =>
      (item.basic || !small) &&
      (!item.node || mayInsert(editor, item.node)) &&
      (item.node !== "media" || files) &&
      words.every((word) => `${item.label} ${item.keywords}`.toLowerCase().includes(word)),
  );
}
