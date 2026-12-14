import Link from "next/link";

import { baseline, drawCanvas, type DrawnLine, type DrawnShape, type TextBlock } from "@/modules/pages/canvas-drawing";
import type { IconView } from "@/modules/drawing-icons/icon-tree";
import { canvasOutline } from "@/modules/pages/canvas-export";
import type { Canvas } from "@/modules/pages/content";

import { MissingIcon, UploadedIcon } from "./uploaded-icon";

// A drawing as SVG made by React, which escapes all text (D7). No script: it is drawn on the server
// for readers, and colors follow light and dark mode through the theme's variables.

function Lines({ text, className }: { text: TextBlock; className?: string }) {
  return text.lines.map((line, index) => (
    <text
      key={index}
      x={text.x}
      y={baseline(text, index)}
      fontSize={text.size}
      fontWeight={text.bold ? "bold" : undefined}
      textAnchor={text.anchor}
      className={className}
    >
      {line}
    </text>
  ));
}

/** An icon: one of ours from its paths, or an uploaded one from its checked tree (Phase 22). */
function ShapeIcon({ icon, icons, prefix }: { icon: NonNullable<DrawnShape["icon"]>; icons: Icons; prefix: string }) {
  if (icon.uploaded) {
    const found = icons[icon.uploaded];
    return found ? <UploadedIcon tree={found.tree} box={icon} prefix={prefix} /> : <MissingIcon box={icon} />;
  }
  return (
    <g className="canvas-icon" transform={`translate(${icon.x} ${icon.y}) scale(${icon.size / 24})`}>
      <path d={icon.paths} />
    </g>
  );
}

type Icons = Readonly<Record<string, IconView>>;

/** One shape, where it is in the drawing. Also drawn by the editor for each shape. */
export function ShapeFigure({
  shape,
  linked,
  icons = {},
  prefix = "",
}: {
  shape: DrawnShape;
  linked?: boolean;
  /** Uploaded icons the drawing uses, by ID. */
  icons?: Icons;
  /** Keeps an uploaded icon's names apart from others on the page. */
  prefix?: string;
}) {
  const { outline, box } = shape;
  return (
    <g
      className="canvas-shape"
      data-kind={shape.attrs.kind}
      data-color={shape.attrs.color}
      data-vendor={shape.vendor}
      data-linked={linked || undefined}
    >
      {outline.type === "rect" && (
        <rect className="canvas-edge" x={box.x} y={box.y} width={box.width} height={box.height} rx={outline.radius} strokeDasharray={shape.dashed ? "6 4" : undefined} />
      )}
      {outline.type === "ellipse" && (
        <ellipse className="canvas-edge" cx={box.x + box.width / 2} cy={box.y + box.height / 2} rx={box.width / 2} ry={box.height / 2} />
      )}
      {outline.type === "path" && <path className="canvas-edge" d={outline.d} />}
      {shape.details.map((d, index) => (
        <path key={index} className="canvas-detail" d={d} />
      ))}
      {shape.icon && <ShapeIcon icon={shape.icon} icons={icons} prefix={`${prefix}${shape.attrs.id}-`} />}
      {shape.tag && <Lines text={shape.tag} className="canvas-tag" />}
      <Lines text={shape.text} />
    </g>
  );
}

export function LineFigure({ line }: { line: DrawnLine }) {
  return (
    <g className="canvas-line" data-color={line.attrs.color}>
      <path d={line.d} strokeDasharray={line.attrs.dash === "dashed" ? "6 4" : undefined} />
      {line.heads.map((points, index) => (
        <polygon key={index} points={points} />
      ))}
      {line.label && (
        <>
          <rect className="canvas-label" x={line.label.box.x} y={line.label.box.y} width={line.label.box.width} height={line.label.box.height} rx={3} />
          <Lines text={line.label} />
        </>
      )}
    </g>
  );
}

/** The drawing, its description, and its shapes and connections as a list (D7). */
export function CanvasPicture({
  canvas,
  links = {},
  icons = {},
  prefix = "",
}: {
  canvas: Canvas;
  links?: Record<string, string>;
  icons?: Icons;
  /** Set where the same drawing may be on the page twice, such as an included page. */
  prefix?: string;
}) {
  const drawing = drawCanvas(canvas);
  const outline = canvasOutline(canvas, icons);
  const names = `ic-${prefix}${canvas.attrs.id}-`;
  const { x, y, width, height } = drawing.view;
  const label = canvas.attrs.description || "Drawing";
  const linked = outline.shapes.filter((shape) => shape.pageId && links[shape.pageId]);
  return (
    <figure className="canvas-figure" data-canvas-layout={canvas.attrs.layout}>
      <div className="canvas-scroll" tabIndex={0} role="group" aria-label={label}>
        <svg
          role="img"
          aria-label={label}
          className="canvas-picture"
          viewBox={`${x} ${y} ${width} ${height}`}
          width={width}
          height={height}
        >
          {drawing.empty && (
            <text x={x + width / 2} y={y + height / 2} fontSize={14} textAnchor="middle" className="canvas-empty">
              Empty drawing
            </text>
          )}
          {drawing.holders.map((shape) => (
            <ShapeFigure key={shape.attrs.id} shape={shape} icons={icons} prefix={names} />
          ))}
          {drawing.lines.map((line) => (
            <LineFigure key={line.attrs.id} line={line} />
          ))}
          {drawing.shapes.map((shape) => (
            <ShapeFigure
              key={shape.attrs.id}
              shape={shape}
              linked={Boolean(shape.attrs.pageId && links[shape.attrs.pageId])}
              icons={icons}
              prefix={names}
            />
          ))}
        </svg>
      </div>
      {canvas.attrs.description && <figcaption>{canvas.attrs.description}</figcaption>}
      {linked.length > 0 && (
        <p className="canvas-links">
          Linked pages:{" "}
          {linked.map((shape, index) => (
            <span key={shape.id}>
              {index > 0 && ", "}
              <Link href={links[shape.pageId!]} className="text-link">
                {shape.name}
              </Link>
            </span>
          ))}
        </p>
      )}
      {outline.shapes.length > 0 && (
        <details className="canvas-outline">
          <summary>Shapes and connections</summary>
          <ul className="ml-6 list-disc">
            {outline.shapes.map((shape) => (
              <li key={shape.id}>
                {`${shape.kind}: `}
                {shape.pageId && links[shape.pageId] ? (
                  <Link href={links[shape.pageId]} className="text-link">
                    {shape.name}
                  </Link>
                ) : (
                  shape.name
                )}
              </li>
            ))}
          </ul>
          {outline.lines.length > 0 && (
            <ul className="ml-6 list-disc">
              {outline.lines.map((line, index) => (
                <li key={index}>{`${line.from} to ${line.to}${line.text ? `, ${line.text}` : ""}`}</li>
              ))}
            </ul>
          )}
        </details>
      )}
    </figure>
  );
}
