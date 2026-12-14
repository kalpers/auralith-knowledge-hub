import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { getSchema } from "@tiptap/core";
import { EditorState } from "@tiptap/pm/state";
import { initProseMirrorDoc, updateYFragment } from "@tiptap/y-tiptap";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";

import { PageContent } from "@/components/page-content";
import { fillDocument, readDocument } from "@/modules/collaboration/live-document";
import { CONTENT_FIELD } from "@/modules/collaboration/live-protocol";
import { pageText } from "@/modules/search/search-rules";
import { compareContent } from "@/modules/versions/compare";

import { drawCanvas, wrapText } from "./canvas-drawing";
import { canvasMermaid, canvasOutline, canvasSvg, escapeXml, mermaidText } from "./canvas-export";
import { linkedPageIds, parseContent, readContent, SCHEMA_VERSION, type Canvas } from "./content";
import { SHAPE_ICONS, SHAPE_KINDS } from "./content-options";
import { editorExtensions } from "./editor-extensions";

const PAGE = "7d0f6f0e-6f0c-4a53-9d8d-0a4f3cf7f1c1";
const HOSTILE = `"><img src=x onerror=alert(1)><script>alert(1)</script>`;
const doc = (...content: unknown[]) => ({ type: "doc", content });
const p = (value: string) => ({ type: "paragraph", content: [{ type: "text", text: value }] });
const shape = (id: string, attrs: object = {}) => ({
  type: "canvasShape",
  attrs: { id, kind: "rectangle", x: 0, y: 0, width: 160, height: 64, ...attrs },
});
const line = (id: string, from: string, to: string, attrs: object = {}) => ({
  type: "canvasLine",
  attrs: { id, from, to, ...attrs },
});
const canvas = (content: unknown[], attrs: object = {}) => ({
  type: "canvas",
  attrs: { id: "c1", layout: "free", description: "", ...attrs },
  ...(content.length > 0 && { content }),
});

/** Every kind, icon and setting there is. */
const full = canvas(
  [
    ...SHAPE_KINDS.map((kind, index) => shape(`s${index}`, { kind, x: index * 200, y: (index % 3) * 100, text: `${kind}\nsecond line` })),
    ...SHAPE_ICONS.map((icon, index) => shape(`i${index}`, { kind: "icon", icon, x: index * 90, y: 400, width: 80, height: 80, color: "blue", text: icon })),
    shape("linked", { x: 0, y: 600, text: "Linked", pageId: PAGE, color: "green" }),
    line("l1", "s0", "s1"),
    line("l2", "s1", "s2", { fromSide: "bottom", toSide: "top", text: "Yes", dash: "dashed", arrows: "both", color: "red" }),
    line("l3", "s2", "s3", { arrows: "none" }),
  ],
  { description: "Everything" },
);
const parsedCanvas = (value: unknown) => parseContent(doc(value)).content[0] as Canvas;

describe("drawings in the schema", () => {
  it("are accepted, the same as the editor holds them", () => {
    const parsed = parseContent(doc(full, { type: "columns", attrs: { layout: "1-1" }, content: [{ type: "column", content: [canvas([])] }, { type: "column", content: [p("x")] }] }, { type: "expand", attrs: { title: "" }, content: [canvas([shape("a")], { layout: "mindmap" })] }));
    expect(readContent(parsed, SCHEMA_VERSION)).toEqual(parsed);
    const node = getSchema(editorExtensions).nodeFromJSON(parsed);
    node.check();
    expect(parseContent(node.toJSON())).toEqual(parsed);
    // Defaults are left out.
    const lines = (parsed.content[0] as Canvas).content!.filter(({ type }) => type === "canvasLine");
    expect(lines[0].attrs).toEqual({ id: "l1", from: "s0", to: "s1" });
    expect(lines[1].attrs).toMatchObject({ dash: "dashed", arrows: "both" });
  });

  it("survive the live document exactly", () => {
    const parsed = parseContent(doc(full));
    const document = new Y.Doc();
    fillDocument(document, "Title", parsed);
    const loaded = new Y.Doc();
    Y.applyUpdate(loaded, Y.encodeStateAsUpdate(document));
    expect(readDocument(loaded)).toEqual(parsed);
  });

  it("aren't in version 5, whose checker never changes", () => {
    expect(SCHEMA_VERSION).toBe(6);
    expect(() => readContent(doc(canvas([])), 5)).toThrow();
    expect(() => readContent(doc(p("old")), 5)).not.toThrow();
    const source = readFileSync("src/modules/pages/content-v5.ts", "utf8").replaceAll("\r\n", "\n");
    expect(createHash("sha256").update(source).digest("hex")).toMatchInlineSnapshot(`"053572c1ab6992c595b12dbfd1acf416d7395d2a4c5aee434af99316855cb64b"`);
  });

  it.each<[string, unknown]>([
    ["an unknown kind", canvas([shape("a", { kind: "script" })])],
    ["a style", canvas([shape("a", { style: "fill:url(javascript:x)" })])],
    ["SVG in a shape", canvas([shape("a", { svg: "<svg/>" })])],
    ["an address as an icon", canvas([shape("a", { kind: "icon", icon: "https://example.com/x.svg" })])],
    ["a raw color", canvas([shape("a", { color: "#ff0000" })])],
    ["part of a position", canvas([shape("a", { x: 1.5 })])],
    ["a position far away", canvas([shape("a", { y: 100_001 })])],
    ["a position as text", canvas([shape("a", { x: "1" })])],
    ["no size", canvas([shape("a", { width: 0 })])],
    ["a huge size", canvas([shape("a", { height: 4_001 })])],
    ["long text", canvas([shape("a", { text: "x".repeat(201) })])],
    ["a name with spaces", canvas([shape("a b")])],
    ["a shape without a name", canvas([shape("")])],
    ["a page path as a link", canvas([shape("a", { pageId: "../x" })])],
    ["two shapes with one name", canvas([shape("a"), shape("a")])],
    ["two lines with one name", canvas([shape("a"), line("l", "a", "a"), line("l", "a", "a")])],
    ["a line to nothing named", canvas([line("l", "a", "")])],
    ["a line side", canvas([line("l", "a", "b", { fromSide: "middle" })])],
    ["a line style", canvas([line("l", "a", "b", { dash: "dotted" })])],
    ["arrows", canvas([line("l", "a", "b", { arrows: "start" })])],
    ["a line color", canvas([line("l", "a", "b", { color: "black" })])],
    ["text in a drawing", canvas([p("x")])],
    ["content in a shape", canvas([{ ...shape("a"), content: [p("x")] }])],
    ["a drawing in a drawing", canvas([canvas([])])],
    ["a layout", canvas([], { layout: "grid" })],
    ["a long description", canvas([], { description: "x".repeat(501) })],
    ["a drawing without a name", canvas([], { id: "" })],
    ["a drawing in a table", { type: "table", content: [{ type: "tableRow", content: [{ type: "tableCell", content: [canvas([])] }] }] }],
    ["a drawing in a panel", { type: "panel", attrs: { kind: "info" }, content: [canvas([])] }],
    ["too many shapes", canvas(Array.from({ length: 501 }, (_, index) => shape(`s${index}`)))],
    ["too many lines", canvas(Array.from({ length: 801 }, (_, index) => line(`l${index}`, "a", "b")))],
    ["too many drawings", { type: "expand", attrs: { title: "" }, content: Array.from({ length: 21 }, (_, index) => canvas([], { id: `c${index}` })) }],
  ])("refuse %s", (_name, block) => {
    expect(() => parseContent(doc(block))).toThrow("not valid");
  });

  it("keep lines whose shape is gone, and don't draw them (D4)", () => {
    const parsed = parsedCanvas(canvas([shape("a"), line("l", "a", "gone")]));
    expect(parsed.content).toHaveLength(2);
    expect(drawCanvas(parsed).lines).toEqual([]);
    expect(canvasOutline(parsed).lines).toEqual([]);
  });

  it("merge two people's changes to different shapes, shape by shape (D2)", () => {
    const schema = getSchema(editorExtensions);
    const base = new Y.Doc();
    fillDocument(base, "Title", parseContent(doc(canvas([shape("a", { text: "A" }), shape("b", { text: "B" })]))));
    const [one, two] = [new Y.Doc(), new Y.Doc()];
    for (const copy of [one, two]) Y.applyUpdate(copy, Y.encodeStateAsUpdate(base));

    // Each person's editor changes one shape, as moving or retyping it does.
    const change = (document: Y.Doc, id: string, values: Record<string, unknown>) => {
      const fragment = document.getXmlFragment(CONTENT_FIELD);
      const { doc: before, meta } = initProseMirrorDoc(fragment, schema);
      const { tr } = EditorState.create({ doc: before });
      before.descendants((node, position) => {
        if (node.type.name === "canvasShape" && node.attrs.id === id) {
          for (const [name, value] of Object.entries(values)) tr.setNodeAttribute(position, name, value);
        }
      });
      document.transact(() => updateYFragment(document, fragment, tr.doc, meta));
    };
    change(one, "a", { x: 300, y: 40 });
    change(two, "b", { text: "Renamed" });
    change(two, "a", { color: "red" });
    Y.applyUpdate(one, Y.encodeStateAsUpdate(two));
    Y.applyUpdate(two, Y.encodeStateAsUpdate(one));

    const merged = readDocument(one);
    expect(merged).toEqual(readDocument(two));
    const shapes = (merged!.content[0] as Canvas).content!.map(({ attrs }) => attrs);
    expect(shapes).toEqual([
      { id: "a", kind: "rectangle", x: 300, y: 40, width: 160, height: 64, text: "A", color: "red" },
      { id: "b", kind: "rectangle", x: 0, y: 0, width: 160, height: 64, text: "Renamed" },
    ]);
  });
});

describe("drawing a drawing", () => {
  const render = (value: unknown, links: Record<string, string> = {}) =>
    renderToStaticMarkup(PageContent({ content: parseContent(doc(value)), links, people: {}, embeds: {}, files: {} }));

  it("draws every kind as SVG with a description and a list", () => {
    const html = render(full, { [PAGE]: "/spaces/x/pages/target" });
    expect(html).toContain('role="img" aria-label="Everything"');
    for (const kind of SHAPE_KINDS) expect(html).toContain(`data-kind="${kind}"`);
    expect(html.match(/class="canvas-line"/g)).toHaveLength(3);
    expect(html).toContain("<polygon");
    expect(html).toContain("Shapes and connections");
    expect(html).toContain("Decision: decision second line");
    expect(html).toContain("rectangle second line to rounded second line");
    expect(html).toContain('href="/spaces/x/pages/target"');
    expect(html).not.toMatch(/<script|<foreignObject|<image|<iframe/);
  });

  it("links only to pages the reader can view (D10)", () => {
    const html = render(full);
    expect(html).not.toContain("<a ");
    expect(html).not.toContain("Linked pages");
    expect(html).not.toContain("data-linked");
  });

  it("escapes hostile text everywhere", () => {
    const html = render(canvas([shape("a", { text: HOSTILE }), shape("b", { x: 300 }), line("l", "a", "b", { text: HOSTILE })], { description: HOSTILE }));
    expect(html).not.toMatch(/<script|<img/);
    expect(html).toContain("&lt;script&gt;");
  });

  it("says when a drawing is empty", () => {
    expect(render(canvas([]))).toContain("Empty drawing");
  });

  it("fits the view around the shapes", () => {
    const drawing = drawCanvas(parsedCanvas(canvas([shape("a", { x: -50, y: 10 }), shape("b", { x: 300, y: 200, width: 100, height: 100 })])));
    expect(drawing.view).toEqual({ x: -66, y: -6, width: 482, height: 322 });
    expect(drawing.shapes).toHaveLength(2);
  });

  it("wraps text into lines that fit, and shortens what doesn't", () => {
    expect(wrapText("one two three", 70, 100, 14)).toEqual(["one two", "three"]);
    expect(wrapText("a\nb", 100, 100, 14)).toEqual(["a", "b"]);
    expect(wrapText("abcdefghijklmnop", 40, 100, 14)).toEqual(["abcde", "fghij", "klmno", "p"]);
    expect(wrapText("one two three four", 40, 20, 14)).toEqual(["one…"]);
  });
});

describe("drawings as text", () => {
  it("escape SVG for the PDF", () => {
    const parsed = parsedCanvas(canvas([shape("a", { text: HOSTILE }), shape("b", { x: 300, text: "a & b" }), line("l", "a", "b", { text: "'x'" })]));
    const { svg, width } = canvasSvg(parsed, {
      text: Object.fromEntries(["gray", "red", "orange", "yellow", "green", "teal", "blue", "purple"].map((color) => [color, "#000000"])) as never,
      soft: Object.fromEntries(["gray", "red", "orange", "yellow", "green", "teal", "blue", "purple"].map((color) => [color, "#ffffff"])) as never,
    });
    expect(width).toBe(492);
    expect(svg).not.toMatch(/<script|<img|onerror="/);
    expect(svg).toContain("&lt;script&gt;");
    expect(svg).toContain("a &amp; b");
    expect(svg).toContain("&#39;x&#39;");
    expect(escapeXml("a\u0007b<")).toBe("ab&lt;");
  });

  it("write Mermaid that can't be broken out of", () => {
    expect(mermaidText('a"]; click n1 "javascript:x" <b>#1`\nb')).toBe("a#quot;]; click n1 #quot;javascript:x#quot; #lt;b#gt;#35;1#96; b");
    const parsed = parsedCanvas(
      canvas([
        shape("a", { kind: "terminal", text: "Start" }),
        shape("b", { kind: "decision", text: 'Ok "really"?' }),
        shape("c", { kind: "database" }),
        line("l1", "a", "b"),
        line("l2", "b", "c", { text: "yes", dash: "dashed", arrows: "both" }),
        line("l3", "c", "gone"),
      ]),
    );
    expect(canvasMermaid(parsed)).toBe(
      'flowchart LR\n  n1(["Start"])\n  n2{"Ok #quot;really#quot;?"}\n  n3[(" ")]\n  n1 --> n2\n  n2 <-.->|"yes"| n3',
    );
  });

  it("write a mind map as a tree from its central topic", () => {
    const parsed = parsedCanvas(
      canvas(
        [
          shape("t1", { kind: "topic", text: "One" }),
          shape("c", { kind: "central", text: "Plan" }),
          shape("t2", { kind: "topic", text: "Two" }),
          shape("t3", { kind: "topic", text: "Under one" }),
          line("l1", "c", "t1"),
          line("l2", "c", "t2"),
          line("l3", "t1", "t3"),
          line("l4", "t3", "c"),
        ],
        { layout: "mindmap" },
      ),
    );
    expect(canvasMermaid(parsed)).toBe('mindmap\n  n2(("Plan"))\n    n1("One")\n      n4("Under one")\n    n3("Two")');
  });

  it("are found by search, with their links", () => {
    const content = parseContent(doc(full));
    const { text } = pageText(content, {});
    expect(text).toContain("Everything");
    expect(text).toContain("decision second line");
    expect(text).toContain("Yes");
    expect(linkedPageIds(content)).toEqual([PAGE]);
  });

  it("are compared whole, and a moved shape is a change (D9)", () => {
    const older = parseContent(doc(canvas([shape("a")])));
    const moved = parseContent(doc(canvas([shape("a", { x: 10 })])));
    const compare = (a: typeof older, b: typeof older) => compareContent({ title: "T", content: a }, { title: "T", content: b });
    expect(compare(older, older).changed).toBe(false);
    const changed = compare(older, moved);
    expect(changed.changed).toBe(true);
    expect(changed.blocks.map(({ kind }) => kind)).toEqual(["removed", "added"]);
  });
});
