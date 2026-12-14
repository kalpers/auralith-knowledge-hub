import type { Canvas, CanvasLine, CanvasShape, LineAttrs, ShapeAttrs } from "./content";
import { HOLDER_KINDS, type LineSide, type ShapeIcon } from "./content-options";

// How a drawing looks, worked out from its checked data without React or the browser (D7). Readers,
// the editor and the PDF export all draw from this, so they look the same.

export type Box = { x: number; y: number; width: number; height: number };
export type Point = { x: number; y: number };

/** The outline of a shape: a rectangle with rounded corners, an ellipse or a path. */
export type Outline =
  | { type: "rect"; radius: number }
  | { type: "ellipse" }
  | { type: "path"; d: string }
  | { type: "none" };

export type TextBlock = { x: number; y: number; size: number; bold: boolean; anchor: "start" | "middle"; lines: string[] };

export type DrawnShape = {
  attrs: ShapeAttrs;
  box: Box;
  outline: Outline;
  /** Lines drawn inside the outline, such as a subprocess's sides. */
  details: string[];
  dashed: boolean;
  text: TextBlock;
  icon?: { x: number; y: number; size: number; paths: string };
};

export type DrawnLine = {
  attrs: LineAttrs;
  d: string;
  /** Each arrowhead, as polygon points. */
  heads: string[];
  label?: TextBlock & { box: Box };
};

export type Drawing = {
  view: Box;
  /** Containers and lanes, drawn first. */
  holders: DrawnShape[];
  lines: DrawnLine[];
  shapes: DrawnShape[];
  empty: boolean;
};

const PADDING = 16;
const FONT = 14;
const LINE_HEIGHT = 1.25;
/** About the width of an average character in Noto Sans, as a part of its size. */
const CHARACTER = 0.56;

/** Our own icons, drawn on a 24 by 24 grid with lines (D11). */
export const ICON_PATHS: Record<ShapeIcon, string> = {
  server: "M4 3h16v7H4z M4 14h16v7H4z M7 6.5h1 M7 17.5h1",
  database:
    "M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3z M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6 M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3",
  queue: "M2 8h5v8H2z M9.5 8h5v8h-5z M17 8h5v8h-5z",
  storage: "M4 6h16l-2 14H6z M4 6c0-1.1 3.6-2 8-2s8 .9 8 2",
  user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M4 21c0-4 3.6-6 8-6s8 2 8 6",
  group:
    "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z M2 20c0-3.5 3-5.5 7-5.5s7 2 7 5.5 M16 4.5a3.5 3.5 0 0 1 0 6.5 M18 14.8c2.4.6 4 2.3 4 5.2",
  browser: "M3 4h18v16H3z M3 8h18 M6 6h.01 M8.5 6h.01",
  mobile: "M7 2h10v20H7z M11 18h2",
  firewall:
    "M3 5h18v14H3z M3 9.7h18 M3 14.3h18 M9 5v4.7 M15 5v4.7 M6 9.7v4.6 M12 9.7v4.6 M18 9.7v4.6 M9 14.3V19 M15 14.3V19",
  loadBalancer: "M9 3h6 M12 3v6 M12 9l-7 6 M12 9v6 M12 9l7 6 M3 15h4v5H3z M10 15h4v5h-4z M17 15h4v5h-4z",
  network:
    "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M3 12h18 M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9 M12 3c-2.5 2.6-3.8 5.6-3.8 9s1.3 6.4 3.8 9",
  api: "M8 4c-2 0-3 1-3 3v2c0 1.5-1 3-2 3 1 0 2 1.5 2 3v2c0 2 1 3 3 3 M16 4c2 0 3 1 3 3v2c0 1.5 1 3 2 3-1 0-2 1.5-2 3v2c0 2-1 3-3 3",
  cloud: "M7 19a5 5 0 0 1-.6-10A6 6 0 0 1 18 8.5a4.5 4.5 0 0 1-.5 10.5z",
  function: "M15 3c-2.5 0-3.5 1.5-4 4l-2 10c-.5 2.5-1.5 4-4 4 M7 10h8",
  containerImage: "M12 2l9 5v10l-9 5-9-5V7z M3 7l9 5 9-5 M12 12v10",
  key: "M7.5 21a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11z M11.5 11.5L20 3 M16 7l3 3 M18 5l2 2",
};

const round = (value: number) => Math.round(value * 10) / 10;

function outlineOf({ kind, width: w, height: h }: ShapeAttrs, x: number, y: number): Outline {
  switch (kind) {
    case "rectangle":
    case "container":
    case "lane":
    case "subprocess":
      return { type: "rect", radius: kind === "container" ? 8 : 0 };
    case "rounded":
    case "topic":
      return { type: "rect", radius: Math.min(12, h / 3) };
    case "terminal":
      return { type: "rect", radius: h / 2 };
    case "ellipse":
    case "central":
      return { type: "ellipse" };
    case "decision":
      return { type: "path", d: `M${x + w / 2} ${y}L${x + w} ${y + h / 2}L${x + w / 2} ${y + h}L${x} ${y + h / 2}Z` };
    case "data": {
      const skew = round(Math.min(w * 0.15, h * 0.5));
      return { type: "path", d: `M${x + skew} ${y}H${x + w}L${x + w - skew} ${y + h}H${x}Z` };
    }
    case "document": {
      const wave = round(Math.min(10, h / 6));
      const bottom = y + h - wave;
      return {
        type: "path",
        d: `M${x} ${y}H${x + w}V${bottom}C${round(x + w * 0.75)} ${bottom - wave} ${round(x + w * 0.5)} ${bottom + wave * 2} ${x} ${bottom}Z`,
      };
    }
    case "database": {
      const lid = round(Math.min(12, h / 5));
      return {
        type: "path",
        d: `M${x} ${y + lid}A${w / 2} ${lid} 0 0 1 ${x + w} ${y + lid}V${y + h - lid}A${w / 2} ${lid} 0 0 1 ${x} ${y + h - lid}Z`,
      };
    }
    case "note": {
      const fold = round(Math.min(14, w / 4, h / 4));
      return { type: "path", d: `M${x} ${y}H${x + w - fold}L${x + w} ${y + fold}V${y + h}H${x}Z` };
    }
    case "text":
    case "icon":
      return { type: "none" };
  }
}

function detailsOf({ kind, width: w, height: h }: ShapeAttrs, x: number, y: number): string[] {
  switch (kind) {
    case "subprocess": {
      const inset = Math.min(10, w / 8);
      return [`M${x + inset} ${y}V${y + h}`, `M${x + w - inset} ${y}V${y + h}`];
    }
    case "lane":
      return [`M${x} ${y + 28}H${x + w}`];
    case "database": {
      const lid = round(Math.min(12, h / 5));
      return [`M${x} ${y + lid}A${w / 2} ${lid} 0 0 0 ${x + w} ${y + lid}`];
    }
    case "note": {
      const fold = round(Math.min(14, w / 4, h / 4));
      return [`M${x + w - fold} ${y}V${y + fold}H${x + w}`];
    }
    default:
      return [];
  }
}

/** Text broken into lines that fit, with the last shortened if there are too many. */
export function wrapText(text: string, width: number, height: number, size: number): string[] {
  const perLine = Math.max(1, Math.floor(width / (size * CHARACTER)));
  const most = Math.max(1, Math.floor(height / (size * LINE_HEIGHT)));
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      let rest = word;
      // A word longer than a line is broken.
      while (rest.length > perLine) {
        if (line) lines.push(line);
        lines.push(rest.slice(0, perLine));
        rest = rest.slice(perLine);
        line = "";
      }
      if (!line) line = rest;
      else if (line.length + 1 + rest.length <= perLine) line += ` ${rest}`;
      else {
        lines.push(line);
        line = rest;
      }
    }
    lines.push(line);
  }
  while (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  if (lines.length <= most) return lines;
  const kept = lines.slice(0, most);
  const last = kept[most - 1];
  kept[most - 1] = `${last.slice(0, Math.max(0, perLine - 1))}…`;
  return kept;
}

function textOf(attrs: ShapeAttrs, x: number, y: number): TextBlock {
  const { kind, width: w, height: h } = attrs;
  const text = attrs.text ?? "";
  const bold = kind === "central" || kind === "container" || kind === "lane";
  const size = kind === "central" ? 16 : FONT;
  if (kind === "container" || kind === "lane") {
    return { x: x + 10, y: y + 8, size, bold, anchor: "start", lines: wrapText(text, w - 20, size * LINE_HEIGHT, size) };
  }
  if (kind === "icon") {
    const top = y + Math.min(w, h * 0.6);
    return { x: x + w / 2, y: top + 4, size, bold, anchor: "middle", lines: wrapText(text, w, y + h - top - 4, size) };
  }
  // Leave room for the slanted or curved edges.
  const inner = kind === "decision" || kind === "ellipse" || kind === "central" ? 0.7 : 0.9;
  const lines = wrapText(text, w * inner - 8, h * (kind === "decision" ? 0.7 : 1) - 8, size);
  const tall = lines.length * size * LINE_HEIGHT;
  return { x: x + w / 2, y: y + (h - tall) / 2, size, bold, anchor: "middle", lines };
}

export function drawShape(node: CanvasShape): DrawnShape {
  const { attrs } = node;
  const { x, y, width, height } = attrs;
  const shape: DrawnShape = {
    attrs,
    box: { x, y, width, height },
    outline: outlineOf(attrs, x, y),
    details: detailsOf(attrs, x, y),
    dashed: attrs.kind === "container",
    text: textOf(attrs, x, y),
  };
  if (attrs.kind === "icon") {
    const size = Math.min(width, height * 0.6);
    shape.icon = { x: x + (width - size) / 2, y, size, paths: ICON_PATHS[attrs.icon ?? "server"] };
  }
  return shape;
}

const center = (box: Box): Point => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });

/** The middle of a side. Without a chosen side, the one facing the other shape. */
function anchor(box: Box, side: LineSide | undefined, toward: Point): { point: Point; side: LineSide } {
  const middle = center(box);
  const chosen =
    side ??
    (Math.abs(toward.x - middle.x) * box.height > Math.abs(toward.y - middle.y) * box.width
      ? toward.x > middle.x
        ? "right"
        : "left"
      : toward.y > middle.y
        ? "bottom"
        : "top");
  const points: Record<LineSide, Point> = {
    top: { x: middle.x, y: box.y },
    right: { x: box.x + box.width, y: middle.y },
    bottom: { x: middle.x, y: box.y + box.height },
    left: { x: box.x, y: middle.y },
  };
  return { point: points[chosen], side: chosen };
}

const NORMALS: Record<LineSide, Point> = {
  top: { x: 0, y: -1 },
  right: { x: 1, y: 0 },
  bottom: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
};

/** A curve leaving and arriving straight out of each side. */
export function linePath(
  from: Box,
  to: Box,
  sides: { fromSide?: LineSide; toSide?: LineSide } = {},
): { d: string; start: Point; end: Point; c1: Point; c2: Point; middle: Point } {
  const start = anchor(from, sides.fromSide, center(to));
  const end = anchor(to, sides.toSide, center(from));
  const distance = Math.hypot(end.point.x - start.point.x, end.point.y - start.point.y);
  const reach = Math.max(24, distance * 0.4);
  const c1 = { x: start.point.x + NORMALS[start.side].x * reach, y: start.point.y + NORMALS[start.side].y * reach };
  const c2 = { x: end.point.x + NORMALS[end.side].x * reach, y: end.point.y + NORMALS[end.side].y * reach };
  // The curve's point halfway along, for its label.
  const middle = {
    x: (start.point.x + 3 * c1.x + 3 * c2.x + end.point.x) / 8,
    y: (start.point.y + 3 * c1.y + 3 * c2.y + end.point.y) / 8,
  };
  const p = (point: Point) => `${round(point.x)} ${round(point.y)}`;
  return {
    d: `M${p(start.point)}C${p(c1)} ${p(c2)} ${p(end.point)}`,
    start: start.point,
    end: end.point,
    c1,
    c2,
    middle,
  };
}

/** An arrowhead at a point, pointing away from where the curve came from. */
function head(tip: Point, from: Point): string {
  const length = Math.hypot(tip.x - from.x, tip.y - from.y) || 1;
  const ux = (tip.x - from.x) / length;
  const uy = (tip.y - from.y) / length;
  const back = { x: tip.x - ux * 10, y: tip.y - uy * 10 };
  const left = { x: back.x - uy * 5, y: back.y + ux * 5 };
  const right = { x: back.x + uy * 5, y: back.y - ux * 5 };
  return [tip, left, right].map(({ x, y }) => `${round(x)},${round(y)}`).join(" ");
}

export function drawLine(node: CanvasLine, boxes: ReadonlyMap<string, Box>): DrawnLine | undefined {
  const { attrs } = node;
  const from = boxes.get(attrs.from);
  const to = boxes.get(attrs.to);
  // A line to a shape that is gone isn't drawn (D4).
  if (!from || !to) return undefined;
  const path = linePath(from, to, attrs);
  const arrows = attrs.arrows ?? "end";
  const heads = [
    ...(arrows !== "none" ? [head(path.end, path.c2)] : []),
    ...(arrows === "both" ? [head(path.start, path.c1)] : []),
  ];
  const line: DrawnLine = { attrs, d: path.d, heads };
  if (attrs.text) {
    const size = 12;
    const lines = wrapText(attrs.text, 160, size * LINE_HEIGHT * 3, size);
    const width = Math.max(...lines.map((text) => text.length)) * size * CHARACTER + 8;
    const height = lines.length * size * LINE_HEIGHT + 4;
    line.label = {
      x: path.middle.x,
      y: path.middle.y - height / 2 + 2,
      size,
      bold: false,
      anchor: "middle",
      lines,
      box: { x: path.middle.x - width / 2, y: path.middle.y - height / 2, width, height },
    };
  }
  return line;
}

/** Everything to draw, in order, and the part of the plane that holds it. */
export function drawCanvas(canvas: Canvas): Drawing {
  const nodes = canvas.content ?? [];
  const shapes = nodes.filter((node): node is CanvasShape => node.type === "canvasShape").map(drawShape);
  const boxes = new Map(shapes.map((shape) => [shape.attrs.id, shape.box]));
  const lines = nodes
    .filter((node): node is CanvasLine => node.type === "canvasLine")
    .flatMap((node) => drawLine(node, boxes) ?? []);
  const extents = [...shapes.map(({ box }) => box), ...lines.flatMap(({ label }) => (label ? [label.box] : []))];
  if (extents.length === 0) {
    return { view: { x: 0, y: 0, width: 320, height: 80 }, holders: [], lines: [], shapes: [], empty: true };
  }
  const left = Math.min(...extents.map(({ x }) => x)) - PADDING;
  const top = Math.min(...extents.map(({ y }) => y)) - PADDING;
  const right = Math.max(...extents.map(({ x, width }) => x + width)) + PADDING;
  const bottom = Math.max(...extents.map(({ y, height }) => y + height)) + PADDING;
  const isHolder = (shape: DrawnShape) => HOLDER_KINDS.includes(shape.attrs.kind);
  return {
    view: { x: round(left), y: round(top), width: round(right - left), height: round(bottom - top) },
    holders: shapes.filter(isHolder),
    lines,
    shapes: shapes.filter((shape) => !isHolder(shape)),
    empty: false,
  };
}

/** Where a block of text's first line sits, as SVG measures text from its baseline. */
export function baseline(text: TextBlock, index: number): number {
  return round(text.y + text.size * (0.95 + index * LINE_HEIGHT));
}

/** A shape's text for people who can't see the drawing. */
export function shapeName(shape: ShapeAttrs): string {
  return shape.text?.replaceAll("\n", " ").trim() || "Unnamed shape";
}
