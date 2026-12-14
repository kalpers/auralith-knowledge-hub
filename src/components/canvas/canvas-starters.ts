import type { JSONContent } from "@tiptap/core";

import {
  ICON_NAMES,
  newCanvasId,
  SHAPE_ICONS,
  SHAPE_NAMES,
  type CanvasLayout,
  type ShapeIcon,
  type ShapeKind,
} from "@/modules/pages/content-options";

/** A shape that can be added, with its size and first text (D11). */
export type PaletteItem = {
  key: string;
  label: string;
  kind: ShapeKind;
  icon?: ShapeIcon;
  width: number;
  height: number;
  text: string;
};

const item = (kind: ShapeKind, width: number, height: number, text: string, label = SHAPE_NAMES[kind]): PaletteItem => ({
  key: `${kind}:${label}`,
  label,
  kind,
  width,
  height,
  text,
});

export const PALETTE: { name: string; items: PaletteItem[] }[] = [
  {
    name: "Basic",
    items: [
      item("rectangle", 160, 64, ""),
      item("rounded", 160, 64, ""),
      item("ellipse", 140, 80, ""),
      item("text", 160, 40, "Text"),
      item("note", 160, 120, "Note"),
      item("container", 360, 240, "Group"),
    ],
  },
  {
    name: "Flowchart",
    items: [
      item("terminal", 140, 56, "Start"),
      item("rectangle", 160, 64, "Step", "Process"),
      item("decision", 160, 96, "Question?"),
      item("data", 160, 64, "Input"),
      item("document", 160, 80, "Document"),
      item("database", 120, 96, "Data"),
      item("subprocess", 160, 64, "Subprocess"),
      item("lane", 640, 200, "Lane"),
    ],
  },
  {
    name: "Mind map",
    items: [item("central", 180, 72, "Main idea"), item("topic", 150, 48, "Idea")],
  },
  {
    name: "IT",
    items: SHAPE_ICONS.map((icon) => ({
      key: `icon:${icon}`,
      label: ICON_NAMES[icon],
      kind: "icon" as const,
      icon,
      width: 96,
      height: 96,
      text: ICON_NAMES[icon],
    })),
  },
];

export const PALETTE_ITEMS = PALETTE.flatMap(({ items }) => items);

/** A new shape's content, with its own name, its top left at this point. */
export function shapeContent(item: PaletteItem, at: { x: number; y: number }): JSONContent {
  return {
    type: "canvasShape",
    attrs: {
      id: newCanvasId(),
      kind: item.kind,
      x: Math.round(at.x),
      y: Math.round(at.y),
      width: item.width,
      height: item.height,
      text: item.text || null,
      icon: item.icon ?? null,
    },
  };
}

export function lineContent(from: string, to: string, attrs: Record<string, unknown> = {}): JSONContent {
  return { type: "canvasLine", attrs: { id: newCanvasId(), from, to, ...attrs } };
}

export type Starter = "blank" | "flowchart" | "mindmap" | "architecture";
export const STARTERS: { starter: Starter; label: string; keywords: string }[] = [
  { starter: "blank", label: "Drawing", keywords: "draw shapes diagram canvas boxes" },
  { starter: "flowchart", label: "Flowchart drawing", keywords: "draw flow process diagram" },
  { starter: "mindmap", label: "Mind map", keywords: "draw ideas brainstorm tree" },
  { starter: "architecture", label: "Architecture drawing", keywords: "draw system cloud network diagram" },
];

const find = (kind: ShapeKind, icon?: ShapeIcon) =>
  PALETTE_ITEMS.find((entry) => entry.kind === kind && entry.icon === icon)!;
const shape = (kind: ShapeKind, x: number, y: number, text: string, icon?: ShapeIcon) => {
  const content = shapeContent({ ...find(kind, icon), text }, { x, y });
  return { content, id: String(content.attrs!.id) };
};

/** A drawing to start from, with a few shapes in place (D12). */
export function starterCanvas(starter: Starter): JSONContent {
  const canvas = (layout: CanvasLayout, content: JSONContent[]): JSONContent => ({
    type: "canvas",
    attrs: { id: newCanvasId(), layout, description: "" },
    content,
  });
  switch (starter) {
    case "blank":
      return canvas("free", []);
    case "flowchart": {
      const start = shape("terminal", 10, 0, "Start");
      const step = shape("rectangle", 0, 110, "Do the work");
      const question = shape("decision", 0, 230, "Done?");
      const end = shape("terminal", 10, 380, "End");
      return canvas("free", [
        start.content,
        step.content,
        question.content,
        end.content,
        lineContent(start.id, step.id),
        lineContent(step.id, question.id),
        lineContent(question.id, end.id, { text: "Yes" }),
        lineContent(question.id, step.id, { text: "No", fromSide: "right", toSide: "right" }),
      ]);
    }
    case "mindmap": {
      const middle = shape("central", 0, 60, "Main idea");
      const one = shape("topic", 260, 0, "First idea");
      const two = shape("topic", 260, 120, "Second idea");
      return canvas("mindmap", [
        middle.content,
        one.content,
        two.content,
        lineContent(middle.id, one.id, { arrows: "none" }),
        lineContent(middle.id, two.id, { arrows: "none" }),
      ]);
    }
    case "architecture": {
      const group = shape("container", 150, 0, "Hosting");
      const people = shape("icon", 0, 72, "People", "group");
      const app = shape("icon", 190, 72, "Web app", "browser");
      const api = shape("icon", 330, 72, "API", "api");
      const data = shape("icon", 470, 72, "Database", "database");
      group.content.attrs!.width = 440;
      group.content.attrs!.height = 200;
      return canvas("free", [
        group.content,
        people.content,
        app.content,
        api.content,
        data.content,
        lineContent(people.id, app.id),
        lineContent(app.id, api.id),
        lineContent(api.id, data.id),
      ]);
    }
  }
}
