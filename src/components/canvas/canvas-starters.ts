import type { JSONContent } from "@tiptap/core";

import { SERVICES, servicesOf, VENDOR_KEYS, VENDORS, type CloudService, type Vendor } from "@/modules/pages/cloud-services";
import {
  ICON_NAMES,
  newCanvasId,
  SHAPE_ICONS,
  SHAPE_NAMES,
  type CanvasLayout,
  type GenericIcon,
  type ShapeKind,
} from "@/modules/pages/content-options";

/** A shape that can be added, with its size and first text (D11). */
export type PaletteItem = {
  key: string;
  label: string;
  kind: ShapeKind;
  icon?: GenericIcon;
  /** A built-in cloud service (Phase 22 D3). */
  service?: string;
  /** An icon an admin uploaded (D7). */
  iconId?: string;
  width: number;
  height: number;
  text: string;
};

/** A cloud service as a shape: its icon, its vendor above and its name below (D2). */
export function serviceItem(service: CloudService): PaletteItem {
  return {
    key: `service:${service.key}`,
    label: `${service.name} (${VENDORS[service.vendor]})`,
    kind: "icon",
    service: service.key,
    width: 104,
    height: 112,
    text: service.name,
  };
}

/** An uploaded icon as a shape, named by its file. */
export function uploadedItem(icon: { id: string; name: string }): PaletteItem {
  return { key: `uploaded:${icon.id}`, label: icon.name, kind: "icon", iconId: icon.id, width: 96, height: 96, text: icon.name };
}

/** The built-in libraries, each a vendor's services. */
export const LIBRARIES = VENDOR_KEYS.map((vendor) => ({
  vendor,
  name: VENDORS[vendor],
  items: servicesOf(vendor).map(serviceItem),
}));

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
      service: item.service ?? null,
      iconId: item.iconId ?? null,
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

const find = (kind: ShapeKind, icon?: GenericIcon) =>
  PALETTE_ITEMS.find((entry) => entry.kind === kind && entry.icon === icon)!;
const shape = (kind: ShapeKind, x: number, y: number, text: string, icon?: GenericIcon) => {
  const content = shapeContent({ ...find(kind, icon), text }, { x, y });
  return { content, id: String(content.attrs!.id) };
};

/** Libraries with a starting set, offered in a drawing's own panel (Phase 22 D14). */
export const STARTING_SETS: { vendor: Vendor; services: string[] }[] = [
  { vendor: "aws", services: ["aws.cloudfront", "aws.api-gateway", "aws.lambda", "aws.dynamodb"] },
  { vendor: "azure", services: ["azure.front-door", "azure.app-service", "azure.functions", "azure.cosmos-db"] },
  { vendor: "databricks", services: ["databricks.lakeflow-pipeline", "databricks.delta-table", "databricks.sql-warehouse", "databricks.dashboard"] },
  { vendor: "snowflake", services: ["snowflake.stage", "snowflake.snowpipe", "snowflake.table", "snowflake.warehouse"] },
];

/**
 * A few connected services of one library inside a group, placed with its top left here. Added to
 * a drawing as it is, so it is undone as one step.
 */
export function startingSet(vendor: Vendor, at: { x: number; y: number }): JSONContent[] {
  const set = STARTING_SETS.find((entry) => entry.vendor === vendor);
  if (!set) return [];
  const group = shapeContent({ ...find("container"), text: VENDORS[vendor] }, at);
  group.attrs!.width = 40 + set.services.length * 150;
  group.attrs!.height = 200;
  const items = set.services.map((key, index) =>
    shapeContent(serviceItem(SERVICES.get(key)!), { x: at.x + 30 + index * 150, y: at.y + 56 }),
  );
  const lines = items.slice(1).map((item, index) => lineContent(String(items[index].attrs!.id), String(item.attrs!.id)));
  return [group, ...items, ...lines];
}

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
