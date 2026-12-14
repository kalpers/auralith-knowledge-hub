import type { Editor, JSONContent } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

import type { Canvas, CanvasLine, CanvasShape, LineAttrs, ShapeAttrs } from "@/modules/pages/content";

// A drawing in the editor's document. Every change is one transaction of the shared draft, so it
// merges with other people's and is undone as one step (D2, D14).

export type FoundCanvas = { node: ProseMirrorNode; position: number };

/** The drawing with this name, wherever it is now. */
export function findCanvas(editor: Editor, id: string): FoundCanvas | undefined {
  let found: FoundCanvas | undefined;
  editor.state.doc.descendants((node, position) => {
    if (found) return false;
    if (node.type.name === "canvas" && node.attrs.id === id) {
      found = { node, position };
      return false;
    }
    // Drawings sit in the page, columns and expands, never in text.
    return !node.isTextblock;
  });
  return found;
}

/** Attributes without the ones left empty. */
function kept<T>(attrs: Record<string, unknown>): T {
  return Object.fromEntries(Object.entries(attrs).filter(([, value]) => value !== null && value !== undefined)) as T;
}

/** The drawing as content, to draw. What isn't checked yet is drawn as it is. */
export function canvasOf(node: ProseMirrorNode): Canvas {
  const content: (CanvasShape | CanvasLine)[] = [];
  node.forEach((child) => {
    if (child.type.name === "canvasShape") content.push({ type: "canvasShape", attrs: kept<ShapeAttrs>(child.attrs) });
    if (child.type.name === "canvasLine") {
      // The editor holds the defaults, which content leaves out.
      const attrs = kept<Record<string, unknown>>(child.attrs);
      if (attrs.dash === "solid") delete attrs.dash;
      if (attrs.arrows === "end") delete attrs.arrows;
      content.push({ type: "canvasLine", attrs: attrs as LineAttrs });
    }
  });
  return {
    type: "canvas",
    attrs: { id: String(node.attrs.id), layout: node.attrs.layout === "mindmap" ? "mindmap" : "free", description: String(node.attrs.description ?? "") },
    ...(content.length > 0 && { content }),
  };
}

/** The uploaded icons the drawing's shapes use (Phase 22 D7). */
export function uploadedIconsOf(canvas: Canvas | undefined): string[] {
  return (canvas?.content ?? []).flatMap((node) => (node.type === "canvasShape" && node.attrs.iconId ? [node.attrs.iconId] : []));
}

export type CanvasEdit = {
  /** The drawing's own settings. */
  canvas?: Record<string, unknown>;
  /** Attributes of shapes and lines, by name. Only values that differ are sent. */
  update?: ReadonlyMap<string, Record<string, unknown>>;
  /** Shapes and lines to remove, with the lines of removed shapes. */
  remove?: ReadonlySet<string>;
  /** Shapes and lines to add at the end, so they are drawn above the others. */
  add?: JSONContent[];
};

/** Changes the drawing in one step, which is undone as one. Nothing happens if it is gone. */
export function editCanvas(editor: Editor, id: string, edit: CanvasEdit): void {
  const found = findCanvas(editor, id);
  if (!found || !editor.isEditable) return;
  const { node, position } = found;
  const { tr } = editor.state;
  for (const [name, value] of Object.entries(edit.canvas ?? {})) {
    if (node.attrs[name] !== value) tr.setNodeAttribute(position, name, value);
  }
  const ranges: [number, number][] = [];
  const remove = edit.remove ?? new Set<string>();
  node.forEach((child, offset) => {
    const at = position + 1 + offset;
    const name = String(child.attrs.id);
    const gone =
      remove.has(name) ||
      (child.type.name === "canvasLine" && (remove.has(String(child.attrs.from)) || remove.has(String(child.attrs.to))));
    if (gone) {
      ranges.push([at, at + child.nodeSize]);
      return;
    }
    // Attributes don't change sizes, so positions stay right.
    for (const [attribute, value] of Object.entries(edit.update?.get(name) ?? {})) {
      if (child.attrs[attribute] !== value) tr.setNodeAttribute(at, attribute, value);
    }
  });
  // From the end, so earlier positions stay right.
  for (const [from, to] of ranges.reverse()) tr.delete(from, to);
  if (edit.add?.length) {
    const end = tr.mapping.map(position + node.nodeSize - 1, -1);
    tr.insert(end, edit.add.map((item) => editor.schema.nodeFromJSON(item)));
  }
  if (tr.docChanged) editor.view.dispatch(tr);
}
