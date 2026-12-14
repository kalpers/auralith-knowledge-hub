import { readFileSync } from "node:fs";
import path from "node:path";

import { getSchema } from "@tiptap/core";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PageContent } from "@/components/page-content";
import { LIBRARIES, serviceItem, startingSet, STARTING_SETS } from "@/components/canvas/canvas-starters";
import type { IconView } from "@/modules/drawing-icons/icon-tree";
import { pageText } from "@/modules/search/search-rules";

import { drawCanvas, ICON_PATHS } from "./canvas-drawing";
import { canvasMermaid, canvasOutline, canvasSvg, vendorTagColor } from "./canvas-export";
import { mixColors, SERVICES, serviceName, TAG_BRAND_SHARE, VENDOR_COLORS, VENDOR_KEYS, VENDORS } from "./cloud-services";
import { parseContent, uploadedIconIds, type Canvas } from "./content";
import { CATEGORY_ICONS, SHAPE_ICONS } from "./content-options";
import { editorExtensions } from "./editor-extensions";

// Phase 22: built-in cloud service libraries and uploaded icons in drawings.

const ICON = "6b4f2a39-1c55-4d8e-9a64-3f1f6c1f0a11";
const GONE = "0c9f0a3e-3b7b-4e1a-8d4c-55a7a1b7c2d3";
const doc = (...content: unknown[]) => ({ type: "doc", content });
const shape = (id: string, attrs: object = {}) => ({
  type: "canvasShape",
  attrs: { id, kind: "icon", x: 0, y: 0, width: 104, height: 112, ...attrs },
});
const canvas = (content: unknown[]) => ({ type: "canvas", attrs: { id: "c1", layout: "free", description: "" }, content });
const parsedCanvas = (value: unknown) => parseContent(doc(value)).content[0] as Canvas;
const PALETTE = { text: { gray: "#111", red: "#111", orange: "#111", yellow: "#111", green: "#111", teal: "#111", blue: "#111", purple: "#111" }, soft: { gray: "#eee", red: "#eee", orange: "#eee", yellow: "#eee", green: "#eee", teal: "#eee", blue: "#eee", purple: "#eee" } };
const uploaded: IconView = {
  id: ICON,
  name: "Pipeline",
  tree: {
    viewBox: [0, 0, 18, 18],
    nodes: [
      { name: "defs", attrs: {}, children: [{ name: "linearGradient", attrs: { id: "g" }, children: [{ name: "stop", attrs: { offset: "0", "stop-color": "#0078d4" } }] }] },
      { name: "path", attrs: { d: "M0 0h18v18H0z", fill: "url(#g)" } },
    ],
  },
};

describe("the built-in libraries (D1 to D3)", () => {
  it("name every service once, with a vendor and one of our own icons", () => {
    expect(VENDOR_KEYS).toEqual(["aws", "azure", "microsoft", "databricks", "snowflake", "gcp", "kubernetes"]);
    for (const [key, service] of SERVICES) {
      expect(key).toBe(`${service.vendor}.${key.slice(service.vendor.length + 1)}`);
      expect(key).toMatch(/^[a-z]+\.[a-z0-9-]+$/);
      expect(ICON_PATHS[service.icon]).toMatch(/^M/);
      expect(service.name.length).toBeGreaterThan(1);
    }
    for (const vendor of VENDOR_KEYS) expect([...SERVICES.values()].filter((service) => service.vendor === vendor).length).toBeGreaterThanOrEqual(14);
    expect(SERVICES.size).toBe(LIBRARIES.flatMap((library) => library.items).length);
    // Every category icon is used by some service, and drawn.
    const used = new Set([...SERVICES.values()].map((service) => service.icon));
    for (const icon of CATEGORY_ICONS) expect(used.has(icon), icon).toBe(true);
    for (const icon of [...SHAPE_ICONS, ...CATEGORY_ICONS]) expect(ICON_PATHS[icon]).toMatch(/^M[\d\s.,MmLlHhVvCcSsQqAaZz-]+$/);
  });

  it("are stored by key, checked, and kept by the editor", () => {
    const value = doc(canvas([shape("a", { service: "snowflake.warehouse", text: "Reporting" }), shape("b", { iconId: ICON }), shape("c", { icon: "server" })]));
    const parsed = parseContent(value);
    expect((parsed.content[0] as Canvas).content!.map(({ attrs }) => attrs)).toEqual([
      expect.objectContaining({ service: "snowflake.warehouse" }),
      expect.objectContaining({ iconId: ICON }),
      expect.objectContaining({ icon: "server" }),
    ]);
    const node = getSchema(editorExtensions).nodeFromJSON(parsed);
    node.check();
    expect(parseContent(node.toJSON())).toEqual(parsed);
    expect(uploadedIconIds(parsed)).toEqual([ICON]);
  });

  it.each<[string, object]>([
    ["an unknown service", { service: "aws.everything" }],
    ["a vendor alone", { service: "aws" }],
    ["a service as a key elsewhere", { service: "toString" }],
    ["a category icon stored as an icon", { icon: "warehouse" }],
    ["a service and an icon", { service: "aws.s3", icon: "storage" }],
    ["a service and an uploaded icon", { service: "aws.s3", iconId: ICON }],
    ["an icon and an uploaded icon", { icon: "server", iconId: ICON }],
    ["an uploaded icon that isn't an ID", { iconId: "../icons/x.svg" }],
    ["an uploaded icon as SVG", { iconId: "<svg onload=alert(1)>" }],
  ])("refuse %s", (_name, attrs) => {
    expect(() => parseContent(doc(canvas([shape("a", attrs)])))).toThrow();
  });
});

describe("drawing services and uploaded icons", () => {
  const render = (value: unknown, icons: Record<string, IconView> = {}) =>
    renderToStaticMarkup(PageContent({ content: parseContent(doc(value)), links: {}, people: {}, embeds: {}, files: {}, icons }));

  it("names a service's vendor above its icon, in plain text (D2)", () => {
    const html = render(canvas([shape("a", { service: "databricks.notebook", text: "Daily load" })]));
    expect(html).toContain('class="canvas-tag"');
    expect(html).toContain(">Databricks</text>");
    expect(html).toContain(">Daily load</text>");
    expect(html).toContain(ICON_PATHS.notebook);
    // The reader's list names the service.
    expect(html).toMatch(/Notebook \(Databricks\): (<!-- -->)?Daily load/);
  });

  it("draws an uploaded icon from its checked tree, with names kept apart", () => {
    const html = render(canvas([shape("a", { iconId: ICON }), shape("b", { iconId: ICON, x: 200 })]), { [ICON]: uploaded });
    expect(html).toContain('class="canvas-uploaded-icon"');
    expect(html).toContain('id="ic-c1-a-g"');
    expect(html).toContain('id="ic-c1-b-g"');
    expect(html).toContain('fill="url(#ic-c1-a-g)"');
    expect(html).toContain('stop-color="#0078d4"');
    expect(html).toContain("Icon, Pipeline");
  });

  it("draws a placeholder where an uploaded icon is gone, and still reads (D7)", () => {
    const html = render(canvas([shape("a", { iconId: GONE, text: "Old" })]));
    expect(html).toContain("canvas-icon-missing");
    expect(html).toContain(">Old</text>");
  });

  it("never draws a value that isn't allowed, even from a changed tree", () => {
    const tampered = { ...uploaded, tree: { ...uploaded.tree, nodes: [{ name: "path", attrs: { d: "M0 0", onload: "alert(1)", fill: "url(javascript:alert(1))" } }] } } as IconView;
    const html = render(canvas([shape("a", { iconId: ICON })]), { [ICON]: tampered });
    expect(html).not.toContain("onload");
    expect(html).not.toContain("javascript");
    expect(html).toContain('d="M0 0"');
  });

  it("writes services and uploaded icons into the PDF's SVG, escaped and prefixed", () => {
    const { svg } = canvasSvg(parsedCanvas(canvas([shape("a", { service: "aws.lambda" }), shape("b", { iconId: ICON, x: 200 }), shape("c", { iconId: GONE, x: 400 })])), PALETTE, { [ICON]: uploaded });
    expect(svg).toContain(">AWS</text>");
    expect(svg).toContain(ICON_PATHS.function);
    expect(svg).toContain('<linearGradient id="ic-c1-b-g">');
    expect(svg).toContain('fill="url(#ic-c1-b-g)"');
    expect(svg).toContain('stroke-dasharray="2 2"');
  });

  it("names services in Markdown, search and the outline (D15)", () => {
    const value = canvas([shape("a", { service: "snowflake.snowpipe" }), shape("b", { service: "aws.s3", text: "Raw files" }), shape("c", { service: "aws.sqs", text: "SQS" })]);
    const drawing = parsedCanvas(value);
    const mermaid = canvasMermaid(drawing);
    expect(mermaid).toContain('n1["Snowpipe (Snowflake)"]');
    expect(mermaid).toContain('n2["Raw files, S3 (AWS)"]');
    expect(mermaid).toContain('n3["SQS (AWS)"]');
    expect(canvasOutline(drawing).shapes.map(({ kind, name }) => `${kind}: ${name}`)).toEqual([
      "Snowpipe (Snowflake): Snowpipe",
      "S3 (AWS): Raw files",
      "SQS (AWS): SQS",
    ]);
    const text = pageText(parseContent(doc(value)), {}).text;
    expect(text).toContain("Snowflake");
    expect(text).toContain("Raw files");
  });

  it("leaves room for the vendor's name, inside the shape", () => {
    const [drawn] = drawCanvas(parsedCanvas(canvas([shape("a", { service: "gcp.bigquery" })]))).shapes;
    expect(drawn.tag!.lines).toEqual(["Google Cloud"]);
    expect(drawn.icon!.y).toBeGreaterThan(drawn.box.y);
    expect(drawn.icon!.y + drawn.icon!.size).toBeLessThanOrEqual(drawn.text.y);
  });
});

describe("vendor colors (owner, 2026-12-14)", () => {
  const css = readFileSync(path.join(process.cwd(), "src", "app", "globals.css"), "utf8");
  const token = (name: string) => new RegExp(`--${name}:\\s*light-dark\\((#[0-9a-f]{6}),\\s*(#[0-9a-f]{6})\\)`).exec(css)!;
  const [, lightInk, darkInk] = token("color-fg");
  const [, lightPaper, darkPaper] = token("color-canvas");
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((index) => {
      const value = parseInt(hex.slice(index, index + 2), 16) / 255;
      return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a: string, b: string) => {
    const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (high + 0.05) / (low + 0.05);
  };

  it("are the same on screen as in code", () => {
    for (const vendor of VENDOR_KEYS) expect(css).toContain(`--vendor-${vendor}: ${VENDOR_COLORS[vendor]};`);
    const content = readFileSync(path.join(process.cwd(), "src", "app", "content.css"), "utf8");
    expect(content).toContain(`color-mix(in srgb, var(--vendor) ${Math.round(TAG_BRAND_SHARE * 100)}%, var(--color-fg))`);
    for (const vendor of VENDOR_KEYS) expect(content).toContain(`[data-vendor="${vendor}"] { --vendor: var(--vendor-${vendor}); }`);
  });

  it.each(VENDOR_KEYS)("keep %s's name readable in light and dark mode, and in the PDF", (vendor) => {
    const color = VENDOR_COLORS[vendor];
    expect(contrast(mixColors(color, lightInk, TAG_BRAND_SHARE), lightPaper)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(mixColors(color, darkInk, TAG_BRAND_SHARE), darkPaper)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(vendorTagColor(vendor), "#ffffff")).toBeGreaterThanOrEqual(4.5);
  });

  it("mark a service's shape with its vendor on screen, and color it in the PDF", () => {
    const html = renderToStaticMarkup(
      PageContent({ content: parseContent(doc(canvas([shape("a", { service: "snowflake.snowpipe" }), shape("b", { icon: "server", x: 200 })]))), links: {}, people: {}, embeds: {}, files: {}, icons: {} }),
    );
    expect(html.match(/data-vendor="snowflake"/g)).toHaveLength(1);
    const { svg } = canvasSvg(parsedCanvas(canvas([shape("a", { service: "snowflake.snowpipe" }), shape("b", { service: "aws.s3", color: "green", x: 200 })])), PALETTE, {});
    expect(svg).toContain(`stroke="${VENDOR_COLORS.snowflake}"`);
    expect(svg).toContain(`fill="${vendorTagColor("snowflake")}">Snowflake</text>`);
    // A color the writer picked wins over the vendor's.
    expect(svg).not.toContain(`stroke="${VENDOR_COLORS.aws}"`);
  });
});

describe("the palette and starting sets (D13, D14)", () => {
  it("offers each service with its vendor in its name", () => {
    expect(serviceItem(SERVICES.get("azure.cosmos-db")!)).toMatchObject({ label: "Cosmos DB (Azure)", kind: "icon", service: "azure.cosmos-db", text: "Cosmos DB" });
    expect(serviceName("kubernetes.pod")).toBe("Pod (Kubernetes)");
    expect(VENDORS.snowflake).toBe("Snowflake");
  });

  it.each(STARTING_SETS.map(({ vendor }) => vendor))("adds a connected %s set that the schema accepts", (vendor) => {
    const added = startingSet(vendor, { x: 0, y: 300 });
    const parsed = parsedCanvas(canvas(JSON.parse(JSON.stringify(added, (_key, value) => (value === null ? undefined : value)))));
    const shapes = parsed.content!.filter(({ type }) => type === "canvasShape");
    expect(shapes[0].attrs).toMatchObject({ kind: "container", text: VENDORS[vendor] });
    expect(shapes.slice(1).every(({ attrs }) => "service" in attrs && SERVICES.get((attrs as { service: string }).service)?.vendor === vendor)).toBe(true);
    expect(parsed.content!.filter(({ type }) => type === "canvasLine")).toHaveLength(shapes.length - 2);
  });
});
