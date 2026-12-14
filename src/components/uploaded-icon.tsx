import { createElement, type ReactNode } from "react";

import {
  iconTransform,
  isIconAttribute,
  isIconElement,
  prefixed,
  type IconNode,
  type IconTree,
} from "@/modules/drawing-icons/icon-tree";
import { MISSING_ICON } from "@/modules/pages/canvas-export";

// An uploaded icon drawn by React from its checked tree (Phase 22 D8). Only allow-listed elements
// and attributes reach the page, each checked again here, and React escapes every value.

/** SVG attribute names as React spells them. */
const REACT_NAMES: Record<string, string> = {
  "stroke-width": "strokeWidth",
  "stroke-miterlimit": "strokeMiterlimit",
  "stroke-dashoffset": "strokeDashoffset",
  "stroke-dasharray": "strokeDasharray",
  "stroke-linecap": "strokeLinecap",
  "stroke-linejoin": "strokeLinejoin",
  "stroke-opacity": "strokeOpacity",
  "fill-opacity": "fillOpacity",
  "fill-rule": "fillRule",
  "clip-rule": "clipRule",
  "clip-path": "clipPath",
  "stop-color": "stopColor",
  "stop-opacity": "stopOpacity",
};

function nodes(list: readonly IconNode[], prefix: string): ReactNode[] {
  return list.flatMap((node, index) => {
    if (!isIconElement(node.name)) return [];
    const props: Record<string, string | number> = { key: index };
    for (const [name, value] of Object.entries(node.attrs)) {
      if (isIconAttribute(node.name, name, value)) props[REACT_NAMES[name] ?? name] = prefixed(name, value, prefix);
    }
    return [createElement(node.name, props, ...(node.children ? nodes(node.children, prefix) : []))];
  });
}

/** The icon in a square box. The prefix keeps its names apart from other icons on the page. */
export function UploadedIcon({ tree, box, prefix }: { tree: IconTree; box: { x: number; y: number; size: number }; prefix: string }) {
  return (
    <g className="canvas-uploaded-icon" transform={iconTransform(tree, box)}>
      {nodes(tree.nodes, prefix)}
    </g>
  );
}

/** Shown where an uploaded icon is gone or can't be read (D7). */
export function MissingIcon({ box }: { box: { x: number; y: number; size: number } }) {
  return (
    <g className="canvas-icon canvas-icon-missing" transform={`translate(${box.x} ${box.y}) scale(${box.size / 24})`}>
      <path d={MISSING_ICON} strokeDasharray="2 2" />
    </g>
  );
}
