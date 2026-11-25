import { getSchema } from "@tiptap/core";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PageContent } from "@/components/page-content";

import {
  EMPTY_CONTENT,
  isSafeHref,
  linkedPageIds,
  MAX_CONTENT_BYTES,
  parseContent,
  parseContentText,
  readContent,
} from "./content";
import { editorExtensions } from "./editor-extensions";
import { slugify, titleInput } from "./titles";
import { buildTree } from "./tree";

const PAGE_ID = "7d0f6f0e-6f0c-4a53-9d8d-0a4f3cf7f1c1";
const doc = (...content: unknown[]) => ({ type: "doc", content });
const text = (value: string, ...marks: unknown[]) =>
  marks.length ? { type: "text", text: value, marks } : { type: "text", text: value };
const paragraph = (...content: unknown[]) => ({ type: "paragraph", content });
const item = (...content: unknown[]) => ({ type: "listItem", content });

const everything = doc(
  { type: "heading", attrs: { level: 1 }, content: [text("Title")] },
  paragraph(
    text("a", { type: "bold" }, { type: "italic" }),
    text("b", { type: "strike" }, { type: "underline" }),
    text("c", { type: "code" }),
    { type: "hardBreak" },
    text("d", { type: "link", attrs: { href: "https://example.com/?a=1&b=2" } }),
    text("e", { type: "pageLink", attrs: { pageId: PAGE_ID } }),
  ),
  { type: "bulletList", content: [item(paragraph(text("one")), { type: "bulletList", content: [item({ type: "paragraph" })] })] },
  { type: "orderedList", attrs: { start: 3 }, content: [item(paragraph(text("two")))] },
  { type: "blockquote", content: [paragraph(text("quote"))] },
  { type: "horizontalRule" },
  { type: "paragraph" },
);

describe("slugs", () => {
  it.each([
    ["Hello, World!", "hello-world"],
    ["  Trim -- me  ", "trim-me"],
    ["It's here", "its-here"],
    ["Ünïcödé Straße", "ünïcödé-straße"],
    ["会议记录 2026", "会议记录-2026"],
    ["हिन्दी पृष्ठ", "हिन्दी-पृष्ठ"],
    ["דף ראשי", "דף-ראשי"],
    ["Ｆｕｌｌ", "full"],
    ["!!!", ""],
    ["🎉", ""],
    ["../../etc", "etc"],
    ["a/b?c#d%2e", "a-b-c-d-2e"],
  ])("%s becomes %s", (title, slug) => {
    expect(slugify(title)).toBe(slug);
  });

  it("treats composed and decomposed letters alike, and limits length", () => {
    expect(slugify("Café")).toBe(slugify("Café"));
    expect([...slugify("a".repeat(300))]).toHaveLength(100);
  });

  it("refuses titles that can't have one", () => {
    for (const bad of ["", "   ", "!!!", "a\nb", "a\u0000", "x".repeat(201)]) {
      expect(titleInput.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
    expect(titleInput.parse("  Fine title ")).toBe("Fine title");
  });
});

describe("content", () => {
  it("accepts everything in the schema, and reads it back", () => {
    expect(parseContent(everything)).toMatchObject({ type: "doc" });
    expect(readContent(parseContent(everything), 1)).toEqual(parseContent(everything));
    expect(parseContent(EMPTY_CONTENT)).toEqual(EMPTY_CONTENT);
    expect(() => readContent(EMPTY_CONTENT, 2)).toThrow("schema version");
  });

  it("matches the editor's schema", () => {
    const schema = getSchema(editorExtensions);
    const node = schema.nodeFromJSON(parseContent(everything));
    node.check();
    // What the editor sends is accepted, and nothing the editor knows is missing here.
    expect(parseContent(node.toJSON())).toEqual(parseContent(everything));
    expect(Object.keys(schema.nodes).sort()).toEqual(
      ["blockquote", "bulletList", "doc", "hardBreak", "heading", "horizontalRule", "listItem", "orderedList", "paragraph", "text"].sort(),
    );
    expect(Object.keys(schema.marks).sort()).toEqual(
      ["bold", "code", "italic", "link", "pageLink", "strike", "underline"].sort(),
    );
  });

  it.each<[string, unknown]>([
    ["null", null],
    ["a string", "doc"],
    ["an empty document", doc()],
    ["an unknown node", doc({ type: "iframe", attrs: { src: "https://x" } })],
    ["raw HTML", doc({ type: "html", content: "<script>" })],
    ["an extra attribute", doc({ type: "paragraph", attrs: { style: "x" } })],
    ["an extra key", doc({ type: "paragraph", onclick: "x" })],
    ["an unknown mark", doc(paragraph(text("a", { type: "evil" })))],
    ["a mark with attributes", doc(paragraph(text("a", { type: "bold", attrs: { class: "x" } })))],
    ["a repeated mark", doc(paragraph(text("a", { type: "bold" }, { type: "bold" })))],
    ["a script link", doc(paragraph(text("a", { type: "link", attrs: { href: "javascript:alert(1)" } })))],
    ["a link with a class", doc(paragraph(text("a", { type: "link", attrs: { href: "https://x", class: "y" } })))],
    ["a bad page link", doc(paragraph(text("a", { type: "pageLink", attrs: { pageId: "../x" } })))],
    ["empty text", doc(paragraph(text("")))],
    ["a null character", doc(paragraph(text("a\u0000")))],
    ["half a character", doc(paragraph(text("\ud800")))],
    ["text outside a paragraph", doc(text("a"))],
    ["a block in a paragraph", doc(paragraph({ type: "paragraph" }))],
    ["heading level 5", doc({ type: "heading", attrs: { level: 5 } })],
    ["an empty list", doc({ type: "bulletList", content: [] })],
    ["a list item starting with a list", doc({ type: "bulletList", content: [item({ type: "bulletList", content: [item(paragraph())] })] })],
    ["a list without items", doc({ type: "bulletList", content: [paragraph()] })],
    ["a negative start", doc({ type: "orderedList", attrs: { start: -1 }, content: [item(paragraph())] })],
    ["a list style", doc({ type: "orderedList", attrs: { start: 1, type: "a" }, content: [item(paragraph())] })],
  ])("refuses %s", (_name, value) => {
    expect(() => parseContent(value)).toThrow("not valid");
  });

  it("refuses content that is too deep, too large or not JSON", () => {
    let deep: unknown = paragraph();
    for (let i = 0; i < 99; i += 1) deep = { type: "blockquote", content: [deep] };
    expect(() => parseContent(doc(deep))).not.toThrow();
    expect(() => parseContent(doc({ type: "blockquote", content: [deep] }))).toThrow();
    const veryDeep = '{"type":"blockquote","content":['.repeat(20_000) + "]}".repeat(20_000);
    expect(() => parseContentText(`{"type":"doc","content":[${veryDeep}]}`)).toThrow();
    expect(() => parseContentText("x")).toThrow("not valid");
    const large = JSON.stringify(doc(paragraph(text("é".repeat(MAX_CONTENT_BYTES / 2)))));
    expect(() => parseContentText(large)).toThrow("not valid");
  });

  it.each([
    ["https://example.com", true],
    ["http://example.com/a?b=c#d", true],
    ["mailto:a@example.com", true],
    ["javascript:alert(1)", false],
    ["JaVaScRiPt:alert(1)", false],
    [" https://example.com", false],
    ["java\nscript:alert(1)", false],
    ["data:text/html,x", false],
    ["//example.com", false],
    ["/relative", false],
    ["https://", false],
    [`https://example.com/${"a".repeat(2000)}`, false],
  ])("link %j is safe: %s", (href, safe) => {
    expect(isSafeHref(href)).toBe(safe);
  });

  it("finds page links wherever they are", () => {
    const linked = paragraph(text("x", { type: "pageLink", attrs: { pageId: PAGE_ID } }));
    expect(
      linkedPageIds(parseContent(doc({ type: "bulletList", content: [item(linked)] }, linked))),
    ).toEqual([PAGE_ID]);
  });
});

describe("rendering", () => {
  const render = (value: unknown, links: Record<string, string> = {}) =>
    renderToStaticMarkup(PageContent({ content: parseContent(value), links }));

  it("escapes text and shows every node", () => {
    const html = render(doc(paragraph(text("<script>alert(1)</script>"))));
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>");
    const all = render(everything, { [PAGE_ID]: "/spaces/s/pages/p" });
    for (const part of ["<h2", "<strong>", "<em>", "<u>", "<s>", "<code", "<br/>", 'start="3"', "<blockquote", "<hr", 'href="/spaces/s/pages/p"', 'rel="noopener noreferrer nofollow"']) {
      expect(all).toContain(part);
    }
  });

  it("shows a link to a page that can't be viewed as plain text", () => {
    const html = render(doc(paragraph(text("secret", { type: "pageLink", attrs: { pageId: PAGE_ID } }))));
    expect(html).toContain("secret");
    expect(html).not.toContain("<a ");
    expect(html).not.toContain(PAGE_ID);
  });
});

it("puts pages under their nearest visible ancestor", () => {
  const page = (id: string) => ({ id, title: id, slug: id, published: true });
  const all = [
    { id: "a", parentId: null },
    { id: "b", parentId: "a" },
    { id: "c", parentId: "b" },
    { id: "d", parentId: null },
  ];
  const tree = buildTree(all, [page("a"), page("c"), page("d")]);
  expect(tree.map(({ id, children }) => [id, children.map((child) => child.id)])).toEqual([
    ["a", ["c"]],
    ["d", []],
  ]);
  expect(buildTree(all, [page("c")]).map(({ id }) => id)).toEqual(["c"]);
});
