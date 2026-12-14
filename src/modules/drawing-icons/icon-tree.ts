// An uploaded icon as it is stored: a tree of allow-listed SVG shapes with checked values, never
// SVG text (Phase 22 D8). React draws it on screen; `iconTreeXml` writes it for the PDF. Safe to use
// in the browser and on the server.

export const ICON_ELEMENTS = [
  "g",
  "path",
  "rect",
  "circle",
  "ellipse",
  "line",
  "polyline",
  "polygon",
  "defs",
  "linearGradient",
  "radialGradient",
  "stop",
  "clipPath",
] as const;
export type IconElement = (typeof ICON_ELEMENTS)[number];

/** Elements that draw something, as opposed to holding or defining. */
export const DRAWING_ELEMENTS: readonly IconElement[] = ["path", "rect", "circle", "ellipse", "line", "polyline", "polygon"];
/** Their content is only referred to, never drawn where it is. */
const DEFINING_ELEMENTS: readonly IconElement[] = ["defs", "clipPath", "linearGradient", "radialGradient"];

export type IconNode = { name: IconElement; attrs: Record<string, string>; children?: IconNode[] };
export type IconTree = { viewBox: [number, number, number, number]; nodes: IconNode[] };
/** An uploaded icon as readers and the editor receive it. */
export type IconView = { id: string; name: string; tree: IconTree };

export const MAX_ICON_NODES = 3_000;
export const MAX_ICON_DEPTH = 32;
/** The stored tree, as JSON. */
export const MAX_ICON_BYTES = 64 * 1024;
const MAX_VALUE = 32 * 1024;

const NUMBER = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?(px|%)?$/;
const COLOR = /^(#[0-9a-fA-F]{3,8}|rgba?\(\s*[\d.%]+\s*(,\s*[\d.%]+\s*){2,3}\)|[a-zA-Z]{3,20})$/;
const ID = /^[A-Za-z_][\w.-]{0,63}$/;
const REFERENCE = /^url\(\s*#([A-Za-z_][\w.-]{0,63})\s*\)$/;
const PATH = /^[MmLlHhVvCcSsQqTtAaZz0-9eE.,+\-\s]*$/;
const POINTS = /^[0-9eE.,+\-\s]*$/;
const TRANSFORM = /^(\s*(matrix|translate|scale|rotate|skewX|skewY)\s*\([0-9eE.,+\-\s]*\)\s*,?)+\s*$/;
const DASHES = /^(none|[0-9.,+\-\s%]{1,200})$/;

const oneOf =
  (...values: string[]) =>
  (value: string) =>
    values.includes(value);
const number = (value: string) => value.length <= 40 && NUMBER.test(value);
const color = (value: string) => COLOR.test(value);
const reference = (value: string) => REFERENCE.test(value);
const paint = (value: string) => value === "none" || color(value) || reference(value);

/** Every attribute an icon may keep, each with what its value may be. */
export const ICON_ATTRIBUTES: Record<string, (value: string) => boolean> = {
  ...Object.fromEntries(
    [
      "x",
      "y",
      "width",
      "height",
      "cx",
      "cy",
      "r",
      "rx",
      "ry",
      "x1",
      "y1",
      "x2",
      "y2",
      "fx",
      "fy",
      "offset",
      "stroke-width",
      "stroke-miterlimit",
      "stroke-dashoffset",
      "opacity",
      "fill-opacity",
      "stroke-opacity",
      "stop-opacity",
    ].map((name) => [name, number]),
  ),
  fill: paint,
  stroke: paint,
  "stop-color": color,
  d: (value) => value.length <= MAX_VALUE && PATH.test(value),
  points: (value) => value.length <= MAX_VALUE && POINTS.test(value),
  transform: (value) => value.length <= 500 && TRANSFORM.test(value),
  gradientTransform: (value) => value.length <= 500 && TRANSFORM.test(value),
  "fill-rule": oneOf("nonzero", "evenodd"),
  "clip-rule": oneOf("nonzero", "evenodd"),
  "stroke-linecap": oneOf("butt", "round", "square"),
  "stroke-linejoin": oneOf("miter", "round", "bevel"),
  "stroke-dasharray": (value) => DASHES.test(value),
  gradientUnits: oneOf("userSpaceOnUse", "objectBoundingBox"),
  clipPathUnits: oneOf("userSpaceOnUse", "objectBoundingBox"),
  spreadMethod: oneOf("pad", "reflect", "repeat"),
  "clip-path": reference,
  display: oneOf("none", "inline", "block"),
  visibility: oneOf("visible", "hidden"),
  id: (value) => ID.test(value),
  // Only a gradient may refer to another, inside the same icon.
  href: (value) => value.startsWith("#") && ID.test(value.slice(1)),
};

/** Whether an element may keep an attribute with this value. */
export function isIconAttribute(element: IconElement, name: string, value: string): boolean {
  if (!Object.hasOwn(ICON_ATTRIBUTES, name)) return false;
  if (name === "href" && element !== "linearGradient" && element !== "radialGradient") return false;
  return ICON_ATTRIBUTES[name](value.trim());
}

export const isIconElement = (value: unknown): value is IconElement =>
  (ICON_ELEMENTS as readonly unknown[]).includes(value);

function isViewBox(value: unknown): value is IconTree["viewBox"] {
  return (
    Array.isArray(value) &&
    value.length === 4 &&
    value.every((part) => typeof part === "number" && Number.isFinite(part) && Math.abs(part) <= 1_000_000) &&
    value[2] > 0 &&
    value[3] > 0
  );
}

/**
 * A stored tree, checked again as it is read (Phase 22, security rules). Anything unexpected makes
 * the whole icon unusable, so it is drawn as a placeholder.
 */
export function readIconTree(value: unknown): IconTree | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const { viewBox, nodes, ...rest } = value as Record<string, unknown>;
  if (Object.keys(rest).length > 0 || !isViewBox(viewBox) || !Array.isArray(nodes)) return undefined;
  let count = 0;
  const check = (list: unknown[], depth: number): IconNode[] | undefined => {
    if (depth > MAX_ICON_DEPTH) return undefined;
    const out: IconNode[] = [];
    for (const item of list) {
      count += 1;
      if (count > MAX_ICON_NODES || typeof item !== "object" || item === null) return undefined;
      const { name, attrs, children, ...extra } = item as Record<string, unknown>;
      if (Object.keys(extra).length > 0 || !isIconElement(name)) return undefined;
      if (typeof attrs !== "object" || attrs === null || Array.isArray(attrs)) return undefined;
      const kept: Record<string, string> = {};
      for (const [key, text] of Object.entries(attrs)) {
        if (typeof text !== "string" || !isIconAttribute(name, key, text)) return undefined;
        kept[key] = text;
      }
      const node: IconNode = { name, attrs: kept };
      if (children !== undefined) {
        if (!Array.isArray(children)) return undefined;
        const inner = check(children, depth + 1);
        if (!inner) return undefined;
        node.children = inner;
      }
      out.push(node);
    }
    return out;
  };
  const checked = check(nodes, 1);
  return checked && { viewBox: [...viewBox], nodes: checked };
}

/** Whether the tree draws anything outside definitions. */
export function drawsSomething(nodes: readonly IconNode[]): boolean {
  return nodes.some(
    (node) =>
      DRAWING_ELEMENTS.includes(node.name) ||
      (!DEFINING_ELEMENTS.includes(node.name) && drawsSomething(node.children ?? [])),
  );
}

/** Names in an icon made unique on a page, so two icons can't use each other's definitions. */
export function prefixed(name: string, value: string, prefix: string): string {
  if (name === "id") return `${prefix}${value}`;
  if (name === "href") return `#${prefix}${value.slice(1)}`;
  return value.replace(REFERENCE, (_match, id: string) => `url(#${prefix}${id})`);
}

/** Moves and scales the icon into a square box, keeping its shape. */
export function iconTransform(tree: IconTree, box: { x: number; y: number; size: number }): string {
  const [minX, minY, width, height] = tree.viewBox;
  const scale = box.size / Math.max(width, height);
  const left = box.x + (box.size - width * scale) / 2 - minX * scale;
  const top = box.y + (box.size - height * scale) / 2 - minY * scale;
  const round = (value: number) => Math.round(value * 1000) / 1000;
  return `translate(${round(left)} ${round(top)}) scale(${round(scale)})`;
}

/** Text that can go inside an SVG attribute. Values are checked already; this is a second guard. */
function attributeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** The icon as SVG text, for the PDF. Each name is checked again here. */
export function iconTreeXml(tree: IconTree, box: { x: number; y: number; size: number }, prefix: string): string {
  const write = (nodes: readonly IconNode[]): string =>
    nodes
      .filter((node) => isIconElement(node.name))
      .map((node) => {
        const attrs = Object.entries(node.attrs)
          .filter(([name, value]) => isIconAttribute(node.name, name, value))
          .map(([name, value]) => ` ${name}="${attributeXml(prefixed(name, value, prefix))}"`)
          .join("");
        const inner = node.children ? write(node.children) : "";
        return inner ? `<${node.name}${attrs}>${inner}</${node.name}>` : `<${node.name}${attrs}/>`;
      })
      .join("");
  return `<g transform="${iconTransform(tree, box)}">${write(tree.nodes)}</g>`;
}
