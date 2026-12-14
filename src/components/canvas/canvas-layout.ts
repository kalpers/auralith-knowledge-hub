import { Graph, layout } from "@dagrejs/dagre";

import type { Canvas, CanvasLine, CanvasShape } from "@/modules/pages/content";
import { HOLDER_KINDS } from "@/modules/pages/content-options";

// Placing shapes automatically: Tidy up for any drawing, and always for a mind map (D12).

const shapesOf = (canvas: Canvas) =>
  (canvas.content ?? []).filter((node): node is CanvasShape => node.type === "canvasShape");
const linesOf = (canvas: Canvas) =>
  (canvas.content ?? []).filter((node): node is CanvasLine => node.type === "canvasLine");

/**
 * New top left corners for the shapes, in layers along the lines: left to right for a mind map, top
 * to bottom otherwise. Containers and lanes stay where they are. The drawing keeps its top left.
 */
export function tidyPositions(canvas: Canvas): Map<string, { x: number; y: number }> {
  const shapes = shapesOf(canvas).filter(({ attrs }) => !HOLDER_KINDS.includes(attrs.kind));
  const moved = new Map<string, { x: number; y: number }>();
  if (shapes.length === 0) return moved;
  const graph = new Graph();
  graph.setGraph({ rankdir: canvas.attrs.layout === "mindmap" ? "LR" : "TB", nodesep: 40, ranksep: 70 });
  graph.setDefaultEdgeLabel(() => ({}));
  for (const { attrs } of shapes) graph.setNode(attrs.id, { width: attrs.width, height: attrs.height });
  for (const { attrs } of linesOf(canvas)) {
    if (graph.hasNode(attrs.from) && graph.hasNode(attrs.to) && attrs.from !== attrs.to) graph.setEdge(attrs.from, attrs.to);
  }
  layout(graph);
  const left = Math.min(...shapes.map(({ attrs }) => attrs.x));
  const top = Math.min(...shapes.map(({ attrs }) => attrs.y));
  const placed = shapes.map(({ attrs }) => {
    const { x, y } = graph.node(attrs.id) as { x: number; y: number };
    return { id: attrs.id, x: x - attrs.width / 2, y: y - attrs.height / 2 };
  });
  const dx = left - Math.min(...placed.map(({ x }) => x));
  const dy = top - Math.min(...placed.map(({ y }) => y));
  for (const { id, x, y } of placed) moved.set(id, { x: Math.round(x + dx), y: Math.round(y + dy) });
  return moved;
}

/** The topic a mind map topic hangs from, if any. */
export function parentOf(canvas: Canvas, id: string): string | undefined {
  return linesOf(canvas).find(({ attrs }) => attrs.to === id && attrs.from !== id)?.attrs.from;
}

/** The shapes inside a container or lane, which move with it (D13). */
export function heldBy(canvas: Canvas, holderId: string): string[] {
  const shapes = shapesOf(canvas);
  const holder = shapes.find(({ attrs }) => attrs.id === holderId)?.attrs;
  if (!holder || !HOLDER_KINDS.includes(holder.kind)) return [];
  return shapes
    .filter(({ attrs }) =>
      attrs.id !== holderId &&
      attrs.x >= holder.x &&
      attrs.y >= holder.y &&
      attrs.x + attrs.width <= holder.x + holder.width &&
      attrs.y + attrs.height <= holder.y + holder.height,
    )
    .map(({ attrs }) => attrs.id);
}
