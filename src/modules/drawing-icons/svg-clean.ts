import { SaxesParser } from "saxes";

import {
  drawsSomething,
  isIconAttribute,
  isIconElement,
  MAX_ICON_BYTES,
  MAX_ICON_DEPTH,
  MAX_ICON_NODES,
  type IconElement,
  type IconNode,
  type IconTree,
} from "./icon-tree";

// Uploaded SVG made safe (Phase 22 D8). It is parsed strictly, then only allow-listed elements and
// checked attribute values are kept, as data. The SVG text itself is never stored or served.

/** An uploaded SVG file, before cleaning. */
export const MAX_SVG_BYTES = 512 * 1024;

export type SvgProblem = "not-svg" | "unsafe" | "empty" | "too-large" | "too-complex";
export type CleanedSvg = { ok: true; tree: IconTree } | { ok: false; problem: SvgProblem };

class Refused extends Error {
  constructor(readonly problem: SvgProblem) {
    super(problem);
  }
}

type Raw = { name: string; attrs: Record<string, string>; children: Raw[]; text: string };

/** Style properties that may become attributes. Everything else in a style is dropped. */
const STYLE_PROPERTIES = new Set([
  "fill",
  "stroke",
  "stroke-width",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-miterlimit",
  "stroke-dasharray",
  "stroke-dashoffset",
  "opacity",
  "fill-opacity",
  "stroke-opacity",
  "fill-rule",
  "clip-rule",
  "stop-color",
  "stop-opacity",
  "display",
  "visibility",
]);
/** Set on the root, they reach everything inside, so they are kept on a group around it. */
const INHERITED = [...STYLE_PROPERTIES].filter((name) => !["opacity", "stop-color", "stop-opacity", "display"].includes(name));

function declarations(text: string): Record<string, string> {
  const found: Record<string, string> = {};
  for (const part of text.split(";")) {
    const colon = part.indexOf(":");
    if (colon < 0) continue;
    const name = part.slice(0, colon).trim().toLowerCase();
    const value = part.slice(colon + 1).replace(/!important/i, "").trim();
    if (STYLE_PROPERTIES.has(name) && value) found[name] = value;
  }
  return found;
}

/** Rules like ".cls-1 { fill: #fff }" from <style> elements. Any other selector or rule is dropped. */
export function classRules(css: string): Map<string, Record<string, string>> {
  const rules = new Map<string, Record<string, string>>();
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  let depth = 0;
  let start = 0;
  let selector = "";
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === "{") {
      if (depth === 0) {
        selector = text.slice(start, index).trim();
        start = index + 1;
      }
      depth += 1;
    } else if (char === "}") {
      depth -= 1;
      if (depth < 0) return rules;
      if (depth === 0) {
        const body = text.slice(start, index);
        start = index + 1;
        // At-rules such as @media or @import, and anything nested, are left out.
        if (selector.startsWith("@") || body.includes("{")) continue;
        const values = declarations(body);
        for (const one of selector.split(",")) {
          const name = one.trim();
          if (!/^\.[A-Za-z_][\w-]*$/.test(name)) continue;
          rules.set(name.slice(1), { ...rules.get(name.slice(1)), ...values });
        }
      }
    }
  }
  return rules;
}

function parse(text: string): Raw {
  const parser = new SaxesParser({ xmlns: false });
  const root: Raw = { name: "", attrs: {}, children: [], text: "" };
  const stack: Raw[] = [root];
  let count = 0;
  parser.on("error", () => {
    throw new Refused("not-svg");
  });
  // A document type can declare entities, which can be used to attack the reader (D8).
  parser.on("doctype", () => {
    throw new Refused("unsafe");
  });
  parser.on("processinginstruction", () => {
    throw new Refused("unsafe");
  });
  parser.on("opentag", (tag) => {
    count += 1;
    if (count > MAX_ICON_NODES * 2 || stack.length > MAX_ICON_DEPTH * 2) throw new Refused("too-complex");
    const node: Raw = { name: tag.name, attrs: tag.attributes as Record<string, string>, children: [], text: "" };
    stack[stack.length - 1].children.push(node);
    stack.push(node);
  });
  parser.on("closetag", () => {
    stack.pop();
  });
  const addText = (value: string) => {
    const at = stack[stack.length - 1];
    // Only a style's text is used, so other text isn't kept.
    if (at.name === "style" && at.text.length + value.length <= MAX_SVG_BYTES) at.text += value;
  };
  parser.on("text", addText);
  parser.on("cdata", addText);
  try {
    parser.write(text).close();
  } catch (error) {
    if (error instanceof Refused) throw error;
    throw new Refused("not-svg");
  }
  const [svg, ...others] = root.children;
  if (!svg || others.length > 0 || svg.name !== "svg") throw new Refused("not-svg");
  return svg;
}

function viewBoxOf(svg: Raw): IconTree["viewBox"] {
  const box = svg.attrs.viewBox?.trim().split(/[\s,]+/).map(Number);
  if (box && box.length === 4 && box.every(Number.isFinite) && box[2] > 0 && box[3] > 0) {
    return box as IconTree["viewBox"];
  }
  const size = (value: string | undefined) => {
    const found = /^\s*(\d+(\.\d+)?)\s*(px)?\s*$/.exec(value ?? "");
    return found ? Number(found[1]) : undefined;
  };
  const width = size(svg.attrs.width);
  const height = size(svg.attrs.height);
  if (!width || !height) throw new Refused("not-svg");
  return [0, 0, width, height];
}

/** The text of every <style> element, wherever it is, such as inside <defs>. */
function styleText(node: Raw): string {
  return [node.name === "style" ? node.text : "", ...node.children.map(styleText)].join("\n");
}

/** Keeps a raw element's allowed attributes, with class rules and its own style applied. */
function cleanAttributes(name: IconElement, raw: Record<string, string>, rules: Map<string, Record<string, string>>) {
  const merged: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    // Older files write xlink:href; it means the same.
    merged[key === "xlink:href" ? "href" : key] = value;
  }
  // Class rules win over attributes, and the element's own style over both, as in CSS.
  for (const className of (raw.class ?? "").split(/\s+/).filter(Boolean)) Object.assign(merged, rules.get(className));
  Object.assign(merged, declarations(raw.style ?? ""));
  const kept: Record<string, string> = {};
  for (const [key, value] of Object.entries(merged)) {
    const trimmed = value.trim();
    if (isIconAttribute(name, key, trimmed)) kept[key] = trimmed;
  }
  return kept;
}

/** An uploaded SVG file as a safe icon, or why it can't be one. */
export function cleanSvg(text: string): CleanedSvg {
  try {
    if (text.length > MAX_SVG_BYTES) throw new Refused("too-large");
    const svg = parse(text.replace(/^﻿/, ""));
    const viewBox = viewBoxOf(svg);
    const rules = classRules(styleText(svg));
    let count = 0;
    const clean = (children: Raw[], depth: number): IconNode[] => {
      if (depth > MAX_ICON_DEPTH) throw new Refused("too-complex");
      const out: IconNode[] = [];
      for (const child of children) {
        // Anything not on the list goes, with everything inside it: scripts, images, links,
        // foreign content, text, animation and "use" among them.
        if (!isIconElement(child.name)) continue;
        count += 1;
        if (count > MAX_ICON_NODES) throw new Refused("too-complex");
        const node: IconNode = { name: child.name, attrs: cleanAttributes(child.name, child.attrs, rules) };
        const inner = clean(child.children, depth + 1);
        if (inner.length > 0) node.children = inner;
        out.push(node);
      }
      return out;
    };
    let nodes = clean(svg.children, 1);
    // Paint set on the root reaches everything, so it is kept on a group.
    const rootPaint = cleanAttributes("g", Object.fromEntries(INHERITED.flatMap((name) => (svg.attrs[name] ? [[name, svg.attrs[name]]] : []))), rules);
    const fromStyle = cleanAttributes("g", { style: svg.attrs.style ?? "", class: svg.attrs.class ?? "" }, rules);
    const paint = { ...rootPaint, ...fromStyle };
    if (Object.keys(paint).length > 0 && nodes.length > 0) nodes = [{ name: "g", attrs: paint, children: nodes }];
    if (!drawsSomething(nodes)) throw new Refused("empty");
    const tree: IconTree = { viewBox, nodes };
    if (Buffer.byteLength(JSON.stringify(tree)) > MAX_ICON_BYTES) throw new Refused("too-large");
    return { ok: true, tree };
  } catch (error) {
    if (error instanceof Refused) return { ok: false, problem: error.problem };
    throw error;
  }
}
