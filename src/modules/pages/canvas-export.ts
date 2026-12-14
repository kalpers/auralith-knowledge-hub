import { baseline, drawCanvas, shapeName, type DrawnLine, type DrawnShape, type Outline, type TextBlock } from "./canvas-drawing";
import type { Canvas, CanvasLine, CanvasShape, ShapeAttrs } from "./content";
import { HOLDER_KINDS, SHAPE_NAMES, type Color } from "./content-options";

// A drawing as text: a list for people who can't see it, Mermaid for Markdown, and SVG for the PDF
// (D7, D8). Nothing here is run; every piece of text is escaped for where it goes.

export type OutlineShape = { id: string; name: string; kind: string; pageId?: string };
export type OutlineLine = { from: string; to: string; text?: string };

const shapesOf = (canvas: Canvas) =>
  (canvas.content ?? []).filter((node): node is CanvasShape => node.type === "canvasShape");
const linesOf = (canvas: Canvas) =>
  (canvas.content ?? []).filter((node): node is CanvasLine => node.type === "canvasLine");

/** The shapes, then each connection between shapes that are still there. */
export function canvasOutline(canvas: Canvas): { shapes: OutlineShape[]; lines: OutlineLine[] } {
  const shapes = shapesOf(canvas).map(({ attrs }) => ({
    id: attrs.id,
    name: shapeName(attrs),
    kind: SHAPE_NAMES[attrs.kind],
    ...(attrs.pageId && { pageId: attrs.pageId }),
  }));
  const names = new Map(shapes.map((shape) => [shape.id, shape.name]));
  const lines = linesOf(canvas).flatMap(({ attrs }) => {
    const from = names.get(attrs.from);
    const to = names.get(attrs.to);
    return from && to ? [{ from, to, ...(attrs.text && { text: attrs.text.replaceAll("\n", " ") }) }] : [];
  });
  return { shapes, lines };
}

/** Text inside a quoted Mermaid label, which can't end the label or hold markup. */
export function mermaidText(text: string): string {
  return text
    .replace(/[\p{C}\n]+/gu, " ")
    .replaceAll("#", "#35;")
    .replaceAll('"', "#quot;")
    .replaceAll("<", "#lt;")
    .replaceAll(">", "#gt;")
    .replaceAll("`", "#96;")
    .trim();
}

function mermaidShape(attrs: ShapeAttrs): string {
  const text = `"${mermaidText(attrs.text ?? "") || " "}"`;
  switch (attrs.kind) {
    case "rounded":
    case "topic":
      return `(${text})`;
    case "terminal":
      return `([${text}])`;
    case "ellipse":
    case "central":
      return `((${text}))`;
    case "decision":
      return `{${text}}`;
    case "data":
      return `[/${text}/]`;
    case "database":
      return `[(${text})]`;
    case "subprocess":
      return `[[${text}]]`;
    default:
      return `[${text}]`;
  }
}

function mermaidArrow(line: CanvasLine["attrs"]): string {
  const dashed = line.dash === "dashed";
  switch (line.arrows ?? "end") {
    case "none":
      return dashed ? "-.-" : "---";
    case "both":
      return dashed ? "<-.->" : "<-->";
    default:
      return dashed ? "-.->" : "-->";
  }
}

/** Mermaid text for the drawing. Positions are lost; Markdown is text (D8). */
export function canvasMermaid(canvas: Canvas): string {
  const shapes = shapesOf(canvas);
  const ids = new Map(shapes.map(({ attrs }, index) => [attrs.id, `n${index + 1}`]));
  const lines = linesOf(canvas).filter(({ attrs }) => ids.has(attrs.from) && ids.has(attrs.to));
  if (canvas.attrs.layout === "mindmap" && shapes.length > 0) {
    const root = shapes.find(({ attrs }) => attrs.kind === "central") ?? shapes.find(({ attrs }) => !lines.some((line) => line.attrs.to === attrs.id)) ?? shapes[0];
    const byId = new Map(shapes.map((shape) => [shape.attrs.id, shape]));
    const out = ["mindmap"];
    const seen = new Set<string>();
    const walk = (shape: CanvasShape, depth: number) => {
      seen.add(shape.attrs.id);
      out.push(`${"  ".repeat(depth)}${ids.get(shape.attrs.id)}${mermaidShape(shape.attrs)}`);
      for (const line of lines) {
        if (line.attrs.from !== shape.attrs.id || seen.has(line.attrs.to)) continue;
        walk(byId.get(line.attrs.to)!, depth + 1);
      }
    };
    walk(root, 1);
    return out.join("\n");
  }
  return [
    "flowchart LR",
    ...shapes.map(({ attrs }) => `  ${ids.get(attrs.id)}${mermaidShape(attrs)}`),
    ...lines.map(({ attrs }) => {
      const label = attrs.text ? `|"${mermaidText(attrs.text)}"|` : "";
      return `  ${ids.get(attrs.from)} ${mermaidArrow(attrs)}${label} ${ids.get(attrs.to)}`;
    }),
  ].join("\n");
}

/** Text that can go inside SVG, between tags or in an attribute. */
export function escapeXml(text: string): string {
  return text
    .replace(/[\p{Cc}]/gu, "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** Light colors, as the PDF is printed on white (D8). The same as the screen's light mode. */
export type Palette = { text: Record<Color, string>; soft: Record<Color, string> };
const INK = "#1d2120";
const EDGE = "#868279";
const FILL = "#ffffff";
const HOLDER = "#f6f5f2";

function outlineXml(outline: Outline, shape: DrawnShape, paint: string): string {
  const { x, y, width, height } = shape.box;
  switch (outline.type) {
    case "rect":
      return `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${outline.radius}"${paint}/>`;
    case "ellipse":
      return `<ellipse cx="${x + width / 2}" cy="${y + height / 2}" rx="${width / 2}" ry="${height / 2}"${paint}/>`;
    case "path":
      return `<path d="${outline.d}"${paint}/>`;
    case "none":
      return "";
  }
}

function textXml(text: TextBlock, color: string): string {
  return text.lines
    .map(
      (line, index) =>
        `<text x="${text.x}" y="${baseline(text, index)}" font-size="${text.size}"${text.bold ? ' font-weight="bold"' : ""} text-anchor="${text.anchor}" fill="${color}">${escapeXml(line)}</text>`,
    )
    .join("");
}

function shapeXml(shape: DrawnShape, palette: Palette): string {
  const { color, kind } = shape.attrs;
  const fill = color ? palette.soft[color] : kind === "note" ? palette.soft.yellow : HOLDER_KINDS.includes(kind) ? HOLDER : FILL;
  const stroke = color ? palette.text[color] : EDGE;
  const paint = ` fill="${fill}" stroke="${stroke}" stroke-width="${kind === "central" ? 2 : 1.25}"${shape.dashed ? ' stroke-dasharray="6 4"' : ""}`;
  const icon = shape.icon
    ? `<g transform="translate(${shape.icon.x} ${shape.icon.y}) scale(${shape.icon.size / 24})" fill="none" stroke="${color ? palette.text[color] : INK}" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="${shape.icon.paths}"/></g>`
    : "";
  const details = shape.details.map((d) => `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="1.25"/>`).join("");
  return outlineXml(shape.outline, shape, paint) + details + icon + textXml(shape.text, INK);
}

function lineXml(line: DrawnLine, palette: Palette): string {
  const color = line.attrs.color ? palette.text[line.attrs.color] : EDGE;
  const dash = line.attrs.dash === "dashed" ? ' stroke-dasharray="6 4"' : "";
  const label = line.label
    ? `<rect x="${line.label.box.x}" y="${line.label.box.y}" width="${line.label.box.width}" height="${line.label.box.height}" rx="3" fill="${FILL}"/>${textXml(line.label, INK)}`
    : "";
  return (
    `<path d="${line.d}" fill="none" stroke="${color}" stroke-width="1.5"${dash}/>` +
    line.heads.map((points) => `<polygon points="${points}" fill="${color}"/>`).join("") +
    label
  );
}

/** The drawing as an SVG document, for pdfmake. Its size is the drawing's own. */
export function canvasSvg(canvas: Canvas, palette: Palette): { svg: string; width: number; height: number } {
  const drawing = drawCanvas(canvas);
  const { x, y, width, height } = drawing.view;
  const body = drawing.empty
    ? `<text x="${x + width / 2}" y="${y + height / 2}" font-size="14" text-anchor="middle" fill="${EDGE}">Empty drawing</text>`
    : [
        ...drawing.holders.map((shape) => shapeXml(shape, palette)),
        ...drawing.lines.map((line) => lineXml(line, palette)),
        ...drawing.shapes.map((shape) => shapeXml(shape, palette)),
      ].join("");
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${x} ${y} ${width} ${height}" font-family="NotoSans">${body}</svg>`,
    width,
    height,
  };
}
