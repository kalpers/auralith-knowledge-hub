import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { getSchema } from "@tiptap/core";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";

import { compareCells } from "@/components/compare-cells";
import { loadEmoji, searchEmoji } from "@/components/editor/emoji";
import { nearestColor } from "@/components/editor/nearest-color";
import { markdownToBlocks } from "@/components/editor/markdown";
import { PageContent, type References } from "@/components/page-content";
import { fillDocument, readDocument } from "@/modules/collaboration/live-document";
import { playerFor, readSiteName } from "@/modules/organization/embed-rules";

import {
  embedUrls,
  fileReferences,
  namedUserIds,
  parseContent,
  readContent,
  SCHEMA_VERSION,
  withFiles,
  withTaskIds,
  type Block,
  type PageContent as Content,
} from "./content";
import { CODE_LANGUAGES, isDate } from "./content-options";
import { editorExtensions } from "./editor-extensions";

const ID = "7d0f6f0e-6f0c-4a53-9d8d-0a4f3cf7f1c1";
const doc = (...content: unknown[]) => ({ type: "doc", content });
const text = (value: string, ...marks: unknown[]) =>
  marks.length ? { type: "text", text: value, marks } : { type: "text", text: value };
const p = (...content: unknown[]) => ({ type: "paragraph", content });
const empty = { type: "paragraph" };
const task = (attrs: object, ...content: unknown[]) => ({
  type: "taskItem",
  attrs: { checked: false, ...attrs },
  content: content.length ? content : [p(text("do it"))],
});
const tasks = (...content: unknown[]) => ({ type: "taskList", content });
const cell = (attrs: object = {}, ...content: unknown[]) => ({
  type: "tableCell",
  ...(Object.keys(attrs).length && { attrs }),
  content: content.length ? content : [p(text("cell"))],
});
const header = (value: string) => ({ type: "tableHeader", content: [p(text(value))] });
const row = (...content: unknown[]) => ({ type: "tableRow", content });
const table = (...content: unknown[]) => ({ type: "table", content });
const panel = (kind: string, ...content: unknown[]) => ({ type: "panel", attrs: { kind }, content });
const expand = (...content: unknown[]) => ({ type: "expand", attrs: { title: "More" }, content });
const columns = (layout: string, ...content: unknown[][]) => ({
  type: "columns",
  attrs: { layout },
  content: content.map((blocks) => ({ type: "column", content: blocks })),
});
const embed = (url: string) => ({ type: "embed", attrs: { url } });
const diagram = (code: string, description = "") => ({ type: "diagram", attrs: { code, description } });
const status = (label: string, color = "green") => ({ type: "status", attrs: { label, color } });
const mention = { type: "mention", attrs: { userId: ID } };

const everything = doc(
  { type: "heading", attrs: { level: 2, textAlign: "center" }, content: [text("Title")] },
  { type: "paragraph", attrs: { textAlign: "right" }, content: [text("a", { type: "textColor", attrs: { color: "red" } }), text("b", { type: "highlight", attrs: { color: "blue" } }), mention, status("Done")] },
  tasks(task({ id: ID, checked: true, assigneeId: ID, due: "2026-12-31" }, p(text("one")), tasks(task({})))),
  { type: "codeBlock", attrs: { language: "typescript" }, content: [text("const a = 1;\n")] },
  { type: "codeBlock" },
  panel("warning", p(text("careful")), { type: "bulletList", content: [{ type: "listItem", content: [empty] }] }),
  expand(p(text("hidden")), table(row(cell())), columns("1-2", [empty], [panel("info", empty)])),
  columns("1-1-1", [p(text("left")), table(row(cell())), embed("https://example.com/a")], [empty], [diagram("a")]),
  table(
    row(header("A"), header("B")),
    row(cell({ colspan: 2, colwidth: [100, 0], color: "yellow" }, p(text("wide")), panel("error", empty))),
    row(cell({ rowspan: 2 }), cell()),
    { type: "tableRow" },
  ),
  embed("https://www.youtube.com/watch?v=abcdefghijk"),
  diagram("flowchart LR\n  A --> B", "A to B"),
);
const media = (attrs: object = {}) => ({
  type: "media",
  attrs: { fileId: ID, number: 1, shown: "image", ...attrs },
});
const withMedia = doc(
  ...everything.content,
  media({ width: 50, align: "right", caption: "A cat", alt: "Cat on a mat" }),
  expand(media({ shown: "video" })),
  columns("1-1", [media({ shown: "file", number: 3 })], [empty]),
  table(row(cell({}, media()))),
);
/** Version 5 adds macros (Phase 12). */
const withMacros = doc(
  ...withMedia.content,
  { type: "tableOfContents", attrs: { maxLevel: 2 } },
  { type: "childPages", attrs: { depth: 3 } },
  { type: "includePage", attrs: { pageId: ID } },
  { type: "includePage", attrs: {} },
  expand({ type: "labelPages", attrs: { labels: ["how-to", "día"], scope: "all", limit: 20 } }),
  columns("1-1", [{ type: "recentPages", attrs: { scope: "space", limit: 10 } }], [{ type: "fileList" }]),
);

describe("schema version 5", () => {
  it("accepts everything, and the same as the editor", () => {
    const parsed = parseContent(withMacros);
    expect(readContent(parsed, SCHEMA_VERSION)).toEqual(parsed);
    const schema = getSchema(editorExtensions);
    const node = schema.nodeFromJSON(parsed);
    node.check();
    expect(parseContent(node.toJSON())).toEqual(parsed);
    expect(Object.keys(schema.nodes).sort()).toEqual(
      "blockquote bulletList canvas canvasLine canvasShape childPages codeBlock column columns diagram doc embed expand fileList hardBreak heading horizontalRule includePage labelPages listItem media mention orderedList panel paragraph recentPages status table tableCell tableHeader tableOfContents tableRow taskItem taskList text".split(" "),
    );
    expect(Object.keys(schema.marks).sort()).toEqual(
      "bold code comment highlight italic link pageLink strike textColor underline".split(" "),
    );
  });

  it("survives the live document exactly", () => {
    const parsed = parseContent(withMacros);
    const document = new Y.Doc();
    fillDocument(document, "Title", parsed);
    const loaded = new Y.Doc();
    Y.applyUpdate(loaded, Y.encodeStateAsUpdate(document));
    expect(readDocument(loaded)).toEqual(parsed);
  });

  it("reads all of version 2 as it was, and allows none of version 3 in it", () => {
    expect(readContent(everything, 2)).toEqual(parseContent(everything));
    for (const block of withMedia.content.slice(everything.content.length)) {
      expect(() => readContent(doc(block), 2)).toThrow();
      expect(() => parseContent(doc(block))).not.toThrow();
    }
    const source = readFileSync("src/modules/pages/content-v2.ts", "utf8").replaceAll("\r\n", "\n");
    expect(createHash("sha256").update(source).digest("hex")).toMatchInlineSnapshot(`"aa5125a413398bfc9224d1f0e78af222a108411c9862ff217a8973292fbc7bbb"`);
  });

  it("reads all of version 4 as it was, and allows none of version 5 in it", () => {
    expect(readContent(withMedia, 4)).toEqual(parseContent(withMedia));
    for (const block of withMacros.content.slice(withMedia.content.length)) {
      expect(() => readContent(doc(block), 4)).toThrow();
      expect(() => parseContent(doc(block))).not.toThrow();
    }
    const source = readFileSync("src/modules/pages/content-v4.ts", "utf8").replaceAll("\r\n", "\n");
    expect(createHash("sha256").update(source).digest("hex")).toMatchInlineSnapshot(`"27cb453cfce5100557c6d5b8b6c398545a04eb105421ee5f570d3dcae14bd2a2"`);
  });

  it("finds files wherever they are, and replaces them", () => {
    const parsed = parseContent(withMedia);
    expect(fileReferences(parsed)).toEqual([
      { fileId: ID, number: 1 },
      { fileId: ID, number: 3 },
    ]);
    const other = "00000000-0000-4000-8000-000000000000";
    const replaced = withFiles(parsed, ({ number }) => number === 3 ? { fileId: other, number: 1 } : undefined);
    expect(fileReferences(replaced)).toEqual([
      { fileId: ID, number: 1 },
      { fileId: other, number: 1 },
    ]);
    expect(fileReferences(parsed)).toHaveLength(2);
    expect(() => parseContent(replaced)).not.toThrow();
  });

  it("never allows in version 1 what only version 2 knows", () => {
    for (const block of everything.content) expect(() => readContent(doc(block), 1)).toThrow();
    // Its checker never changes.
    const source = readFileSync("src/modules/pages/content-v1.ts", "utf8").replaceAll("\r\n", "\n");
    expect(createHash("sha256").update(source).digest("hex")).toMatchInlineSnapshot(`"f6a333f4c1cc4540bce9d36e12bab0efc654eb3e426188ccce742ee07ed83fc8"`);
  });

  it.each<[string, unknown]>([
    ["a raw color", p(text("a", { type: "textColor", attrs: { color: "#f00" } }))],
    ["a style as a color", p(text("a", { type: "highlight", attrs: { color: "red;x:y" } }))],
    ["an unknown alignment", { type: "paragraph", attrs: { textAlign: "justify" } }],
    ["a mention of no one", p({ type: "mention", attrs: { userId: "x" } })],
    ["a mention with a name", p({ type: "mention", attrs: { userId: ID, label: "Ann" } })],
    ["an empty status", p(status("  "))],
    ["a long status", p(status("x".repeat(41)))],
    ["a status color", p(status("x", "pink"))],
    ["a task list without tasks", tasks()],
    ["a task with a bad ID", tasks(task({ id: "1" }))],
    ["a task with a bad date", tasks(task({ due: "2026-02-30" }))],
    ["a task that isn't checked or unchecked", tasks(task({ checked: "yes" }))],
    ["a task starting with a list", tasks(task({}, tasks(task({}))))],
    ["a code language", { type: "codeBlock", attrs: { language: "evil" } }],
    ["marks in code", { type: "codeBlock", content: [text("a", { type: "bold" })] }],
    ["nodes in code", { type: "codeBlock", content: [mention] }],
    ["a panel kind", panel("danger", empty)],
    ["an empty panel", panel("info")],
    ["a panel in a panel", panel("info", panel("info", empty))],
    ["a table in a panel", panel("info", table(row(cell())))],
    ["a panel in a list", { type: "bulletList", content: [{ type: "listItem", content: [empty, panel("info", empty)] }] }],
    ["an expand in an expand", expand(expand(empty))],
    ["an expand in a column", columns("1-1", [expand(empty)], [empty])],
    ["columns in columns", columns("1-1", [columns("1-1", [empty], [empty])], [empty])],
    ["four columns", columns("1-1-1", [empty], [empty], [empty], [empty])],
    ["a column layout", columns("9-1", [empty], [empty])],
    ["a table in a table", table(row(cell({}, table(row(cell())))))],
    ["columns in a table", table(row(cell({}, columns("1-1", [empty], [empty]))))],
    ["an embed in a table", table(row(cell({}, embed("https://example.com"))))],
    ["a table without rows", table()],
    ["text in a table", table(text("a"))],
    ["a cell outside a row", table(cell())],
    ["an empty cell", table(row({ type: "tableCell", content: [] }))],
    ["a huge span", table(row(cell({ colspan: 51 })))],
    ["a negative span", table(row(cell({ rowspan: -1 })))],
    ["part of a span", table(row(cell({ colspan: 1.5 })))],
    ["too many columns", table(row(...Array.from({ length: 51 }, () => cell())))],
    ["too many rows", table(...Array.from({ length: 1001 }, () => ({ type: "tableRow" })))],
    ["widths that don't match", table(row(cell({ colspan: 2, colwidth: [1] })))],
    ["a huge width", table(row(cell({ colwidth: [5000] })))],
    ["a width that isn't a number", table(row(cell({ colwidth: ["1px;x"] })))],
    ["a cell style", table(row(cell({ style: "x" })))],
    ["an http embed", embed("http://example.com")],
    ["a script embed", embed("javascript:alert(1)")],
    ["an embed with a password", embed("https://a:b@example.com")],
    ["an embed with a port", embed("https://example.com:8443")],
    ["an embed without a site", embed("https://localhost/")],
    ["too many embeds", expand(...Array.from({ length: 51 }, () => embed("https://example.com")))],
    ["too many diagrams", expand(...Array.from({ length: 51 }, () => diagram("a")))],
    ["a long diagram", diagram("x".repeat(20_001))],
    ["a diagram with SVG", { type: "diagram", attrs: { code: "a", description: "", svg: "<svg>" } }],
    ["a file by address", media({ src: "https://example.com/x.png" })],
    ["a file without an ID", media({ fileId: undefined })],
    ["a file path as an ID", media({ fileId: "../../etc/passwd" })],
    ["a file version of nothing", media({ number: 0 })],
    ["part of a file version", media({ number: 1.5 })],
    ["a way of showing a file", media({ shown: "html" })],
    ["a width that is too small", media({ width: 1 })],
    ["a width with a unit", media({ width: "50%;x" })],
    ["a file alignment", media({ align: "justify" })],
    ["a long caption", media({ caption: "x".repeat(501) })],
    ["long alt text", media({ alt: "x".repeat(501) })],
    ["content in a file", { ...media(), content: [empty] }],
    ["a file in a panel", panel("info", media())],
    ["a file in a list", { type: "bulletList", content: [{ type: "listItem", content: [empty, media()] }] }],
    ["too many files", expand(...Array.from({ length: 101 }, () => media()))],
    ["content in an embed", { ...embed("https://example.com"), content: [empty] }],
  ])("refuses %s", (_name, block) => {
    expect(() => parseContent(doc(block))).toThrow("not valid");
  });

  it("accepts uneven tables, which merging can leave", () => {
    expect(() =>
      parseContent(doc(table(row(cell(), cell()), row(cell()), row(), row(cell({ rowspan: 9 }))))),
    ).not.toThrow();
  });

  it.each([
    ["2026-12-31", true],
    ["2028-02-29", true],
    ["2026-02-29", false],
    ["2026-13-01", false],
    ["31-12-2026", false],
    ["2026-12-31T00:00", false],
    ["", false],
    [null, false],
  ])("date %j: %s", (value, valid) => {
    expect(isDate(value)).toBe(valid);
  });

  it("finds people and embeds wherever they are", () => {
    const parsed = parseContent(everything);
    expect(namedUserIds(parsed)).toEqual([ID]);
    expect(embedUrls(parsed)).toHaveLength(2);
  });

  it("gives every task its own ID, and all of them new ones for a copy", () => {
    const parsed = parseContent(doc(tasks(task({ id: ID }), task({ id: ID }), task({}))));
    const ids = (content: Content) =>
      (content.content[0] as Extract<Block, { type: "taskList" }>).content.map(({ attrs }) => attrs.id);
    const own = ids(withTaskIds(parsed));
    expect(own[0]).toBe(ID);
    expect(new Set(own).size).toBe(3);
    expect(ids(withTaskIds(parsed, { all: true }))).not.toContain(ID);
    expect(ids(parsed)).toEqual([ID, ID, undefined]);
  });
});

describe("rendering", () => {
  const render = (value: unknown, to: Partial<References> = {}) =>
    renderToStaticMarkup(
      PageContent({ content: parseContent(value), links: {}, people: {}, embeds: {}, files: {}, ...to }),
    );
  const HOSTILE = `"><img src=x onerror=alert(1)><script>alert(1)</script>`;

  it("shows every node", () => {
    const html = render(everything, {
      people: { [ID]: "Ann Author" },
      embeds: { "https://example.com/a": { src: "https://example.com/a", site: "example.com" } },
    });
    for (const part of [
      'style="text-align:center"',
      'data-text-color="red"',
      'data-highlight="blue"',
      "@Ann Author",
      'data-color="green"',
      'type="checkbox"',
      '<time dateTime="2026-12-31">',
      "hljs-keyword",
      'aria-label="Warning"',
      "<details",
      "<summary>More</summary>",
      'data-layout="1-1-1"',
      'colSpan="2"',
      'rowSpan="2"',
      'data-cell-color="yellow"',
      "Show content from example.com",
      'href="https://www.youtube.com/watch?v=abcdefghijk"',
      "flowchart LR",
    ]) {
      expect(html, part).toContain(part);
    }
    // Nothing loads from elsewhere until it is asked for.
    expect(html).not.toMatch(/<iframe|<img|<script/);
  });

  it("escapes hostile text in every place that holds text", () => {
    const html = render(
      doc(
        p(text(HOSTILE), status(HOSTILE.slice(0, 40)), mention),
        tasks(task({}, p(text(HOSTILE)))),
        { type: "codeBlock", attrs: { language: "xml" }, content: [text(HOSTILE)] },
        { type: "expand", attrs: { title: HOSTILE }, content: [empty] },
        table(row(header(HOSTILE), header("b")), row(cell({}, p(text(HOSTILE))), cell()), row(cell(), cell())),
        diagram(HOSTILE, HOSTILE),
        embed("https://example.com/%22%3E%3Cscript%3E?a='\"<b>"),
      ),
      { people: { [ID]: HOSTILE } },
    );
    expect(html).not.toMatch(/<script|<img|<b>|onerror=(?!alert\(1\)&gt;)/);
    expect(html).toContain("&lt;script&gt;");
  });

  const shown = (kind: string, name = "a.bin") => ({
    files: {
      [`${ID}:1`]: { state: "ok" as const, fileId: ID, number: 1, name, kind, size: 2048, width: 4, height: 3, newest: 1 },
    },
  });

  it("shows files as what they are, never as what the content says", () => {
    const image = render(doc(media({ width: 40, align: "left", caption: "Cap", alt: "Alt" })), shown("image/png"));
    expect(image).toContain(`<img src="/api/files/${ID}/1" alt="Alt" loading="lazy" width="4" height="3"/>`);
    expect(image).toContain('style="width:40%"');
    expect(image).toContain("<figcaption>Cap</figcaption>");
    expect(render(doc(media({ shown: "video" })), shown("video/mp4"))).toContain("<video");
    for (const kind of ["text/plain", "application/pdf", "application/octet-stream", "image/svg+xml", "text/html"]) {
      for (const as of ["image", "video", "file"]) {
        const html = render(doc(media({ shown: as })), shown(kind));
        expect(html).not.toMatch(/<img|<video|<iframe|<object|<embed/);
        expect(html).toContain(`href="/api/files/${ID}/1?download"`);
      }
    }
  });

  it("says when a file is gone, and escapes its name and texts", () => {
    expect(render(doc(media()))).toContain("This file was deleted.");
    const trashed = { files: { [`${ID}:1`]: { state: "trashed" as const, fileId: ID, number: 1 } } };
    expect(render(doc(media()), trashed)).toContain("This file is not available.");
    const html = render(doc(media({ shown: "file", caption: HOSTILE, alt: HOSTILE })), shown("text/plain", HOSTILE));
    expect(html).not.toMatch(/<script|<img/);
    const image = render(doc(media({ caption: HOSTILE, alt: HOSTILE })), shown("image/png", HOSTILE));
    expect(image.match(/<img/g)).toHaveLength(1);
    expect(image).not.toContain("<script");
  });

  it("names nobody it doesn't know, and links embeds that aren't allowed", () => {
    expect(render(doc(p(mention)))).toContain("@Unknown person");
    const html = render(doc(embed("https://example.com/")));
    expect(html).toContain('<a href="https://example.com/"');
    expect(html).not.toContain("<button");
  });

  it("highlights every language offered, and leaves very long code plain", () => {
    for (const language of CODE_LANGUAGES) {
      const html = render(doc({ type: "codeBlock", attrs: { language }, content: [text("if x = 1 {}")] }));
      expect(html).toContain(`Code, ${language}`);
    }
    const long = render(doc({ type: "codeBlock", attrs: { language: "json" }, content: [text("[1],".repeat(20_000))] }));
    expect(long).not.toContain("hljs");
  });

  it("offers sorting only where every cell stands alone", () => {
    const plain = [row(header("A"), header("B")), row(cell(), cell()), row(cell(), cell())];
    expect(render(doc(table(...plain)))).toContain("Sort by A");
    expect(render(doc(table(...plain, row(cell({ colspan: 2 })))))).not.toContain("Sort by");
    expect(render(doc(table(...plain, row(cell()))))).not.toContain("Sort by");
    expect(render(doc(table(...plain.slice(1))))).not.toContain("Sort by");
  });
});

describe("embeds", () => {
  const own = "docs.example.com";
  const player = (url: string, ...sites: [string, boolean?][]) =>
    playerFor(url, sites.map(([host, subdomains = false]) => ({ host, subdomains })), own)?.src;

  it.each([
    ["https://www.youtube.com/watch?v=abcdefghijk&t=3", "https://www.youtube-nocookie.com/embed/abcdefghijk"],
    ["https://youtu.be/abcdefghijk", "https://www.youtube-nocookie.com/embed/abcdefghijk"],
    ["https://m.youtube.com/shorts/abcdefghijk", "https://www.youtube-nocookie.com/embed/abcdefghijk"],
    ["https://vimeo.com/123456789", "https://player.vimeo.com/video/123456789"],
  ])("%s plays from %s", (url, src) => {
    expect(player(url, ["youtube.com"], ["vimeo.com"])).toBe(src);
    expect(player(url)).toBeUndefined();
  });

  it("match the exact site, or its subdomains if chosen", () => {
    expect(player("https://a.org/x", ["a.org"])).toBe("https://a.org/x");
    expect(player("https://A.ORG/x", ["a.org"])).toBe("https://a.org/x");
    expect(player("https://b.a.org/x", ["a.org"])).toBeUndefined();
    expect(player("https://b.a.org/x", ["a.org", true])).toBe("https://b.a.org/x");
    for (const url of ["https://nota.org", "https://a.org.evil.com", "https://evil.com/?a.org", "https://a.org@evil.com", "http://a.org", "https://b.a.org.", "https://evil.com\\@a.org"]) {
      expect(player(url, ["a.org", true]), url).toBeUndefined();
    }
  });

  it("never lead back to this site", () => {
    expect(player("https://docs.example.com/x", ["docs.example.com"], ["example.com", true])).toBeUndefined();
    expect(player("https://DOCS.example.com/x", ["example.com", true])).toBeUndefined();
    expect(player("https://other.example.com/x", ["example.com", true])).toBeDefined();
  });

  it.each([
    ["Example.COM", "example.com"],
    [" sub.example.co.uk ", "sub.example.co.uk"],
    ["https://example.com", undefined],
    ["example.com/path", undefined],
    ["example.com:80", undefined],
    ["*.example.com", undefined],
    ["localhost", undefined],
    ["127.0.0.1", undefined],
    ["[::1]", undefined],
    ["a@example.com", undefined],
    ["", undefined],
    ["com", undefined],
  ])("site name %j is %s", (value, name) => {
    expect(readSiteName(value)).toBe(name);
  });
});

it("sorts numbers by value, text by language, and empty cells last", () => {
  const sorted = ["10", "", "b", "$2.50", "a10", "1,000", "a2", "-3", "Ä"].sort(compareCells);
  expect(sorted).toEqual(["-3", "$2.50", "10", "1,000", "a2", "a10", "Ä", "b", ""].sort(compareCells));
  expect(sorted.slice(0, 4)).toEqual(["-3", "$2.50", "10", "1,000"]);
  expect(sorted.indexOf("a2")).toBeLessThan(sorted.indexOf("a10"));
  expect(sorted.at(-1)).toBe("");
});

it.each([
  ["#c00000", "text", "red"],
  ["#0070c0", "text", "blue"],
  ["#00b050", "text", "green"],
  ["#7030a0", "text", "purple"],
  ["#ed7d31", "text", "orange"],
  ["#808080", "text", "gray"],
  ["#000000", "text", undefined],
  ["#1f1f1f", "text", undefined],
  ["#ffffff", "text", undefined],
  ["#ffff00", "background", "yellow"],
  ["#ffe699", "background", "yellow"],
  ["#00ffff", "background", "teal"],
  ["#ff00ff", "background", "purple"],
  ["#d9d9d9", "background", "gray"],
  ["#ffffff", "background", undefined],
  ["rgba(0, 0, 0, 0)", "background", undefined],
  ["red;x", "text", undefined],
] as const)("color %s as %s is nearest %s", (hex, use, color) => {
  expect(nearestColor(hex, use)).toBe(color);
});

it("finds emoji by name", async () => {
  const all = await loadEmoji();
  const characters = (query: string) => searchEmoji(all, query, 10).map(({ character }) => character);
  expect(characters("thumbs_up").join()).toContain("👍");
  expect(characters("rocket")[0]).toBe("🚀");
  expect(characters("qqqqqq")).toEqual([]);
});

describe("Markdown", () => {
  const read = (source: string) => markdownToBlocks(source);

  it("reads the common parts, into valid content", () => {
    const blocks = read(
      "# One\n\n###### Six\n\nHello **bold *both*** _it_ ~~no~~ `code **x**` [link](https://a.org) [bad](javascript:x)\nsame paragraph\n\n- a\n  - b\n- c\n\n3. x\n4. y\n\n- [x] done\n- [ ] not\n\n> quote\n> # in it\n\n```ts\nconst a = `<b>`;\n\n# not a heading\n```\n\n| A | B |\n|---|:-:|\n| 1 | **2** |\n| 3 |\n\n---\n<script>alert(1)</script>",
    );
    expect(() => parseContent({ type: "doc", content: blocks })).not.toThrow();
    expect(blocks.map(({ type }) => type)).toEqual([
      "heading", "heading", "paragraph", "bulletList", "orderedList", "taskList", "blockquote", "codeBlock", "table", "horizontalRule", "paragraph",
    ]);
    expect(blocks[1]).toMatchObject({ attrs: { level: 4 } });
    expect(blocks[4]).toMatchObject({ attrs: { start: 3 } });
    expect(blocks[7]).toMatchObject({ attrs: { language: "typescript" }, content: [{ text: "const a = `<b>`;\n\n# not a heading" }] });
    expect(JSON.stringify(blocks[2])).toContain('"marks":[{"type":"bold"},{"type":"italic"}]');
    expect(JSON.stringify(blocks[2])).toContain("[bad](javascript:x)");
    expect(JSON.stringify(blocks.at(-1))).toContain("<script>");
  });

  it("gives valid content for awkward input", () => {
    for (const source of ["", "-", "- ", "> ", "```", "|", "|\n|-|", "#", "**", "a\u0000b", "- a\n      - b\n  - c\n1. d", "> > > deep", "**a __b** c__", "[x](", "9999999. a", "- [ ] \n  1. x"]) {
      const content = read(source);
      if (content.length > 0) {
        expect(() => parseContent({ type: "doc", content }), JSON.stringify(source)).not.toThrow();
      }
    }
  });
});
