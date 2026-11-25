import { getSchema } from "@tiptap/core";
import { prosemirrorJSONToYXmlFragment, yXmlFragmentToProsemirrorJSON } from "@tiptap/y-tiptap";
import * as Y from "yjs";

import { EMPTY_CONTENT, parseContentText, type PageContent } from "@/modules/pages/content";
import { editorExtensions } from "@/modules/pages/editor-extensions";

import { CONTENT_FIELD, MAX_TITLE, TITLE_FIELD } from "./live-protocol";

const FIELDS = new Set([CONTENT_FIELD, TITLE_FIELD]);
let schema: ReturnType<typeof getSchema> | undefined;

/** Fills a new document. Done once per generation, so histories can't diverge. */
export function fillDocument(document: Y.Doc, title: string, content: PageContent): void {
  schema ??= getSchema(editorExtensions);
  document.getText(TITLE_FIELD).insert(0, title);
  prosemirrorJSONToYXmlFragment(schema, content, document.getXmlFragment(CONTENT_FIELD));
}

export function readTitle(document: Y.Doc): string {
  // Without characters PostgreSQL can't store. Publishing checks the title again.
  return document
    .getText(TITLE_FIELD)
    .toString()
    .replaceAll("\u0000", "")
    .slice(0, MAX_TITLE)
    .toWellFormed();
}

export function writeTitle(document: Y.Doc, title: string): void {
  const text = document.getText(TITLE_FIELD);
  document.transact(() => {
    text.delete(0, text.length);
    text.insert(0, title);
  });
}

type Raw = { attrs?: Record<string, unknown>; marks?: Raw[]; content?: Raw[] };

/** Attributes left at their default are stored as nothing, or as null. */
function dropDefaults(node: Raw): Raw {
  const { attrs, marks, content, ...rest } = node;
  const kept = Object.entries(attrs ?? {}).filter(([, value]) => value !== null);
  return {
    ...rest,
    ...(kept.length > 0 && { attrs: Object.fromEntries(kept) }),
    ...(marks && { marks: marks.map(dropDefaults) }),
    ...(content && { content: content.map(dropDefaults) }),
  };
}

/** The content, or undefined if it isn't exactly what the schema allows. Nothing is dropped. */
export function readDocument(document: Y.Doc): PageContent | undefined {
  try {
    for (const name of document.share.keys()) if (!FIELDS.has(name)) return undefined;
    const raw = yXmlFragmentToProsemirrorJSON(document.getXmlFragment(CONTENT_FIELD)) as Raw;
    if (raw.content?.length === 0) return EMPTY_CONTENT;
    return parseContentText(JSON.stringify(dropDefaults(raw)));
  } catch {
    // Merging can leave it invalid for a moment, and a hostile browser for longer.
    return undefined;
  }
}

/** The file versions that a stored state names, whether or not the rest of it is valid. */
export function filesInState(state: Uint8Array): { fileId: string; number: number }[] {
  const document = new Y.Doc();
  const found: { fileId: string; number: number }[] = [];
  Y.applyUpdate(document, state);
  for (const node of document.getXmlFragment(CONTENT_FIELD).createTreeWalker(() => true)) {
    if (!(node instanceof Y.XmlElement) || node.nodeName !== "media") continue;
    found.push({
      fileId: String(node.getAttribute("fileId")),
      number: Number(node.getAttribute("number")),
    });
  }
  document.destroy();
  return found;
}
