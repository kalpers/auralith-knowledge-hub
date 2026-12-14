import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";

import { parseContent, type Block, type PageContent } from "@/modules/pages/content";

import { pdfLinks, pdfText } from "../../../tests/helpers/pdf-text";

import type { ExportedContent, ExportedPage, ExportPlan } from "./export-model";
import { zipLayout } from "./exports";
import { importedContent, ImportRefusedError, planImport, targetPath } from "./import-plan";
import { markdownToBlocks, readMarkdownDocument } from "./markdown-read";
import { escapeText, writeMarkdown, type MarkdownContext } from "./markdown-write";
import { NameSet, relativePath, safeName } from "./names";
import { renderPdf } from "./pdf-render";
import { pdfDefinition } from "./pdf-write";
import { normalPath, readZip, writeZip, ZipRefusedError } from "./zip";

const ID = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const HIDDEN = "33333333-3333-4333-8333-333333333333";
const PERSON = "44444444-4444-4444-8444-444444444444";
const FILE = "55555555-5555-4555-8555-555555555555";

const doc = (...content: Block[]): PageContent => ({ type: "doc", content });
const text = (value: string, marks?: { type: string; attrs?: unknown }[]) => ({ type: "text", text: value, ...(marks && { marks }) }) as never;
const p = (...parts: never[]): Block => ({ type: "paragraph", content: parts });

const exported = (content: PageContent, extra: Partial<ExportedContent> = {}): ExportedContent => ({
  content,
  links: {},
  people: {},
  files: {},
  icons: {},
  macros: [],
  ...extra,
});

const context: MarkdownContext = {
  page: (id, path) => (id === OTHER ? "Other.md" : path ? `https://docs.example${path}` : undefined),
  file: () => "files/picture.png",
  url: (path) => `https://docs.example${path}`,
};

describe("reading Markdown", () => {
  it("reads CommonMark and GitHub's extensions into valid content", () => {
    const blocks = markdownToBlocks(
      [
        "Setext heading",
        "==============",
        "",
        "    indented code",
        "",
        "A [reference][ref] and <https://auto.example> and www.literal.example.",
        "",
        "[ref]: https://ref.example",
        "",
        "1) one",
        "2) two",
        "",
        "* [ ] open",
        "* [x] done",
        "",
        "| a | b |",
        "|---|---|",
        "| `c\\|d` | e |",
        "",
        "Footnote[^1].",
        "",
        "[^1]: The note.",
        "",
        "<div onclick=\"x\">raw</div>",
      ].join("\n"),
    );
    expect(() => parseContent(doc(...blocks))).not.toThrow();
    expect(blocks.map(({ type }) => type)).toEqual([
      "heading", "codeBlock", "paragraph", "orderedList", "taskList", "table", "paragraph", "paragraph", "paragraph", "paragraph",
    ]);
    const links = JSON.stringify(blocks[2]);
    expect(links).toContain("https://ref.example");
    expect(links).toContain("https://auto.example");
    expect(links).toContain("http://www.literal.example");
    expect(JSON.stringify(blocks.at(-1))).toContain('<div onclick=\\"x\\">raw</div>');
  });

  it("keeps HTML as text and never makes a link that could run", () => {
    const blocks = markdownToBlocks('<script>alert(1)</script>\n\n[x](javascript:alert(1)) <img src=x onerror=y> [d](data:text/html,x)');
    const json = JSON.stringify(blocks);
    expect(json).not.toContain('"href":"javascript');
    expect(json).not.toContain('"href":"data');
    expect(json).toContain("<script>alert(1)</script>");
    expect(json).toContain("<img src=x onerror=y>");
  });

  it("turns Mermaid code into a diagram, and levels 5 and 6 into 4", () => {
    const blocks = markdownToBlocks("```mermaid\ngraph TD; A-->B\n```\n\n##### five\n\n> ```mermaid\n> x\n> ```");
    expect(blocks[0]).toEqual({ type: "diagram", attrs: { code: "graph TD; A-->B", description: "" } });
    expect(blocks[1]).toMatchObject({ type: "heading", attrs: { level: 4 } });
    // Not where a diagram may be.
    expect(blocks[2]).toMatchObject({ type: "blockquote", content: [{ type: "codeBlock" }] });
    expect(() => parseContent(doc(...blocks))).not.toThrow();
  });

  it("takes the title from front matter, or a first level 1 heading, and removes it", () => {
    expect(readMarkdownDocument("---\ntitle: \"From front\"\nother: x\n---\n# Heading\n\nBody").title).toBe("From front");
    const fromHeading = readMarkdownDocument("﻿# The *title*\n\nBody");
    expect(fromHeading.title).toBe("The title");
    expect(fromHeading.blocks.map(({ type }) => type)).toEqual(["paragraph"]);
    expect(readMarkdownDocument("Intro\n\n# Later").title).toBeUndefined();
  });

  it("makes files of pictures it may show, and lifts them out of places that can't hold them", () => {
    const blocks = markdownToBlocks("Before ![alt](a.png) after\n\n- item ![in list](b.png)\n\n![far](https://x.example/c.png)", {
      file: (url, alt, image) => (url.endsWith(".png") && !url.startsWith("http") ? { fileId: FILE, number: 1, shown: image ? "image" : "file", alt } : undefined),
    });
    expect(blocks.map(({ type }) => type)).toEqual(["paragraph", "media", "paragraph", "bulletList", "media", "paragraph"]);
    expect(blocks[1]).toMatchObject({ attrs: { alt: "alt", shown: "image" } });
    // A picture on the internet is a link, never fetched.
    expect(JSON.stringify(blocks[5])).toContain('"href":"https://x.example/c.png"');
    expect(() => parseContent(doc(...blocks))).not.toThrow();
  });

  it("gives valid content for awkward input", () => {
    const sources = ["", "-", "> ", "```", "|\n|-|", "#", "**", "a\u0000b", "> > > > deep", "[x](", "9999999999. a", "- [ ] \n  1. x", "| a |\n|---|\n| ![i](x.png) |", "  \n\t\n", "*".repeat(5000), "[".repeat(3000)];
    for (const source of sources) {
      const blocks = markdownToBlocks(source, { file: () => ({ fileId: FILE, number: 1, shown: "image" }) });
      if (blocks.length > 0) expect(() => parseContent(doc(...blocks)), JSON.stringify(source)).not.toThrow();
    }
  });
});

describe("writing Markdown", () => {
  it("writes every kind of block and mark", () => {
    const content = doc(
      { type: "heading", attrs: { level: 2 }, content: [text("Part")] },
      p(text("bold", [{ type: "bold" }]), text(" "), text("both", [{ type: "bold" }, { type: "italic" }]), text(" "), text("x*y", [{ type: "code" }]), text(" link", [{ type: "link", attrs: { href: "https://a.example" } }])),
      p(text("to other", [{ type: "pageLink", attrs: { pageId: OTHER } }]), text(" and "), text("hidden", [{ type: "pageLink", attrs: { pageId: HIDDEN } }])),
      p({ type: "mention", attrs: { userId: PERSON } } as never, { type: "status", attrs: { label: "Done", color: "green" } } as never),
      { type: "panel", attrs: { kind: "warning" }, content: [p(text("Careful"))] },
      { type: "expand", attrs: { title: "More" }, content: [p(text("Inside"))] },
      { type: "taskList", content: [{ type: "taskItem", attrs: { checked: true }, content: [p(text("done"))] }] },
      { type: "diagram", attrs: { code: "graph TD; A-->B", description: "Flow" } },
      { type: "media", attrs: { fileId: FILE, number: 1, shown: "image", alt: "A picture", caption: "Caption" } },
      { type: "embed", attrs: { url: "https://video.example/1" } },
      { type: "codeBlock", attrs: { language: "typescript" }, content: [{ type: "text", text: "```\nconst a = 1;" }] },
    );
    const markdown = writeMarkdown(
      {
        ...exported(content, {
          links: { [OTHER]: "/spaces/s/pages/other" },
          people: { [PERSON]: "Ada Lovelace" },
          files: { [`${FILE}:1`]: { fileId: FILE, number: 1, name: "picture.png", kind: "image/png", size: 1, width: 1, height: 1, objectKey: FILE } },
        }),
        title: "My # page",
      },
      context,
    );
    expect(markdown).toContain("# My # page");
    expect(markdown).toContain("## Part");
    expect(markdown).toContain("**bold** ***both***");
    expect(markdown).toContain("`x*y`");
    expect(markdown).toContain("[link](https://a.example)");
    expect(markdown).toContain("[to other](Other.md)");
    // A hidden page's link keeps only its text (D8).
    expect(markdown).toContain(" and hidden");
    expect(markdown).toContain("@Ada Lovelace\\[Done\\]");
    expect(markdown).toContain("> **Warning:**");
    expect(markdown).toContain("- [x] done");
    expect(markdown).toContain("```mermaid\ngraph TD; A-->B\n```");
    expect(markdown).toContain("![A picture](files/picture.png)\n\n*Caption*");
    expect(markdown).toContain("````typescript\n```\nconst a = 1;\n````");
    expect(markdown).not.toMatch(/<[a-z]/i);
  });

  it("reads back what it writes", () => {
    const content = doc(
      { type: "heading", attrs: { level: 3 }, content: [text("Title with *stars* and [brackets]")] },
      p(text("1. not a list, # not a heading, | not a table | <b>not html</b> \\ ~~no~~ _x_")),
      { type: "bulletList", content: [{ type: "listItem", content: [p(text("one")), { type: "bulletList", content: [{ type: "listItem", content: [p(text("nested"))] }] }] }] },
      { type: "orderedList", attrs: { start: 3 }, content: [{ type: "listItem", content: [p(text("three"))] }] },
      { type: "blockquote", content: [p(text("quoted"))] },
      { type: "table", content: [{ type: "tableRow", content: [{ type: "tableHeader", content: [p(text("a|b"))] }, { type: "tableHeader", content: [p(text("c"))] }] }, { type: "tableRow", content: [{ type: "tableCell", content: [p(text("1"))] }, { type: "tableCell", content: [p(text("2"))] }] }] },
      { type: "horizontalRule" },
    );
    const markdown = writeMarkdown({ ...exported(content), title: "T" }, context);
    const back = readMarkdownDocument(markdown);
    expect(back.title).toBe("T");
    expect(back.blocks).toEqual(parseContent(content).content);
  });

  it("escapes any text so it reads back the same", () => {
    for (const value of ["*a*", "_b_", "`c`", "[d](e)", "<f>", "# g", "> h", "- i", "+ j", "1. k", "2) l", "| m |", "~~n~~", "\\o", "!p", "&amp;", "q\\", "***", "---", "___"]) {
      const blocks = markdownToBlocks(escapeText(value));
      expect(blocks, value).toEqual([{ type: "paragraph", content: [{ type: "text", text: value }] }]);
    }
  });

  it("shows included pages, and says when one isn't part of the export (C1)", () => {
    const content = doc({ type: "includePage", attrs: { pageId: OTHER } }, { type: "includePage", attrs: { pageId: HIDDEN } });
    const markdown = writeMarkdown(
      {
        ...exported(content, {
          macros: [
            { type: "includePage", state: "shown", page: { id: OTHER, title: "Other", path: "/p/o", ...exported(doc(p(text("Included words")))) } },
            { type: "includePage", state: "not-exported", pageId: HIDDEN, title: "Elsewhere", path: "/p/e" },
          ],
        }),
        title: "Host",
      },
      context,
    );
    expect(markdown).toContain("Included words");
    expect(markdown).toContain("*This included page isn't part of the export:* [Elsewhere](https://docs.example/p/e)");
  });
});

describe("names", () => {
  it("makes titles into names every system takes", () => {
    expect(safeName('a/b\\c:d*e?f"g<h>i|j')).toBe("a_b_c_d_e_f_g_h_i_j");
    expect(safeName("  .hidden.  ")).toBe("hidden");
    expect(safeName("CON")).toBe("_CON");
    expect(safeName("‮evil")).toBe("_evil");
    expect(safeName("...")).toBe("Untitled");
    expect([...safeName("é".repeat(300))].length).toBe(100);
    expect(safeName("日本語", ".md")).toBe("日本語.md");
  });

  it("numbers names used twice, whatever their case", () => {
    const names = new NameSet(["files"]);
    expect([names.take("Guide"), names.take("guide"), names.take("Files"), names.take("Guide")]).toEqual(["Guide", "guide (2)", "Files (2)", "Guide (3)"]);
  });

  it("links from one file to another", () => {
    expect(relativePath("A/B.md", "C.md")).toBe("../C.md");
    expect(relativePath("A/B.md", "A/files/x y.png")).toBe("files/x%20y.png");
    expect(relativePath("A.md", "A/B/C.md")).toBe("A/B/C.md");
  });

  it("lays out a tree as files and folders, with files beside their pages", () => {
    const page = (id: string, title: string, parentId: string | null, files: string[] = []): ExportedPage => ({
      ...exported(doc(p(text("x"))), {
        files: Object.fromEntries(files.map((name, index) => [`${id}${index}:1`, { fileId: `${id}${index}`, number: 1, name, kind: "image/png", size: 1, width: null, height: null, objectKey: "k" }])),
      }),
      id,
      title,
      path: "/x",
      spaceName: "S",
      number: 1,
      publishedAt: new Date(0),
      publishedBy: "P",
      parentId,
    });
    const plan: ExportPlan = {
      pages: [page("a", "Guide", null, ["x.png"]), page("b", "Setup", "a", ["x.png", "X.png"]), page("c", "Setup", "a"), page("d", "files", null)],
      exportedAt: new Date(0),
      exportedBy: "P",
    };
    const { pagePaths, filePaths } = zipLayout(plan);
    expect([...pagePaths.values()]).toEqual(["Guide.md", "Guide/Setup.md", "Guide/Setup (2).md", "files (2).md"]);
    expect([...filePaths.get("a")!.values()]).toEqual(["files/x.png"]);
    expect([...filePaths.get("b")!.values()]).toEqual(["Guide/files/x.png", "Guide/files/X (2).png"]);
  });
});

describe("ZIP files", () => {
  const collect = async (chunks: AsyncIterable<Uint8Array>) => {
    const parts: Uint8Array[] = [];
    for await (const chunk of chunks) parts.push(chunk);
    return new Uint8Array(Buffer.concat(parts));
  };

  it("writes a ZIP that reads back", async () => {
    const bytes = await collect(
      writeZip([
        { path: "Guide.md", data: strToU8("# Guide") },
        { path: "Guide/files/a.bin", data: async function* () { yield new Uint8Array([1, 2]); yield new Uint8Array([3]); } },
      ]),
    );
    const files = readZip(bytes, { fileBytes: 100 });
    expect([...files.keys()]).toEqual(["Guide.md", "Guide/files/a.bin"]);
    expect([...files.get("Guide/files/a.bin")!]).toEqual([1, 2, 3]);
  });

  it("refuses what isn't a ZIP, and ZIPs over the limits", () => {
    const problem = (bytes: Uint8Array, fileBytes = 1000) => {
      try {
        readZip(bytes, { fileBytes });
        return "read";
      } catch (error) {
        return (error as ZipRefusedError).problem;
      }
    };
    expect(problem(strToU8("PK not really"))).toBe("not-a-zip");
    expect(problem(zipSync({ big: new Uint8Array(2000) }))).toBe("file-too-large");
    expect(problem(zipSync(Object.fromEntries(Array.from({ length: 2001 }, (_, index) => [`${index}.md`, strToU8("x")]))))).toBe("too-many-entries");
  });

  it("can't unpack more than a ZIP says it holds", () => {
    // A ZIP bomb's trick: a small stated size for a file that unpacks to much more.
    const zip = zipSync({ "a.md": new Uint8Array(1_000_000) }, { level: 9 });
    const view = new DataView(zip.buffer);
    for (let at = 0; at < zip.length - 4; at += 1) {
      const signature = view.getUint32(at, true);
      if (signature === 0x04034b50) view.setUint32(at + 22, 10, true);
      if (signature === 0x02014b50) view.setUint32(at + 24, 10, true);
    }
    let size = -1;
    try {
      size = readZip(zip, { fileBytes: 100 }).get("a.md")!.length;
    } catch (error) {
      expect(error).toBeInstanceOf(ZipRefusedError);
    }
    expect(size).toBeLessThanOrEqual(10);
  });

  it("keeps paths inside the ZIP", () => {
    expect(normalPath("../../etc/passwd")).toBeUndefined();
    expect(normalPath("a/../../b")).toBeUndefined();
    expect(normalPath("/a//./b\\c.md")).toBe("a/b/c.md");
    expect(normalPath("a/b/../c.md")).toBe("a/c.md");
  });
});

describe("planning an import", () => {
  const source = (path: string, value: string | Uint8Array) => ({ path, bytes: typeof value === "string" ? strToU8(value) : value });

  it("makes a tree from files and folders, in natural order", () => {
    const plan = planImport([
      source("Guide/Step 10.md", "ten"),
      source("Guide/Step 2.md", "two"),
      source("Guide.md", "# The guide"),
      source("Loose/Deep/Page.md", "deep"),
      source("Readme.md", "---\ntitle: Start here\n---\nhi"),
    ]);
    expect(plan.pages.map(({ key, parentKey, title, blocks }) => [key, parentKey, title, blocks === null])).toEqual([
      ["Guide.md", null, "The guide", false],
      ["Guide/Step 2.md", "Guide.md", "Step 2", false],
      ["Guide/Step 10.md", "Guide.md", "Step 10", false],
      ["Loose/", null, "Loose", true],
      ["Loose/Deep/", "Loose/", "Deep", true],
      ["Loose/Deep/Page.md", "Loose/Deep/", "Page", false],
      ["Readme.md", null, "Start here", false],
    ]);
  });

  it("finds the files pages use, and skips the rest", () => {
    const plan = planImport([
      source("a.md", "![x](images/x.png) [spec](docs/spec.pdf) [b](b.md) [web](https://w.example/y.png)"),
      source("b.md", "![up](../outside.png)"),
      source("images/x.png", new Uint8Array([1])),
      source("docs/spec.pdf", new Uint8Array([2])),
      source("unused.png", new Uint8Array([3])),
    ]);
    expect(plan.pages[0].files.sort()).toEqual(["docs/spec.pdf", "images/x.png"]);
    expect(plan.pages[1].files).toEqual([]);
    expect(plan.skipped).toEqual(["unused.png"]);
    expect(targetPath("dir/a.md", "../b.md#part")).toBe("b.md");
    expect(targetPath("a.md", "my%20file.md")).toBe("my file.md");
    expect(targetPath("a.md", "mailto:x@example.com")).toBeUndefined();
  });

  it("links imported pages to each other by ID and files to the page's own copies", () => {
    const plan = planImport([source("a.md", "[to b](b.md) ![pic](p.png) [elsewhere](missing.md)"), source("b.md", "b"), source("p.png", new Uint8Array([1]))]);
    const content = importedContent(plan, plan.pages[0], new Map([["a.md", ID], ["b.md", OTHER]]), new Map([["p.png", { fileId: FILE, shown: "image" }]]));
    const json = JSON.stringify(content);
    expect(json).toContain(`"pageId":"${OTHER}"`);
    expect(json).toContain(`"fileId":"${FILE}"`);
    expect(json).toContain('"text":"elsewhere"');
    expect(json).not.toContain("missing.md");
  });

  it("marks files that can't be pages, and refuses imports without pages or with too many", () => {
    const plan = planImport([source("bad.md", new Uint8Array([0xff, 0xfe, 0x00])), source("huge.md", "x ".repeat(600_000))]);
    expect(plan.pages.map(({ problem }) => problem)).toEqual(["not-utf8", "too-large"]);
    expect(() => planImport([source("a.png", "x")])).toThrow(ImportRefusedError);
    expect(() => planImport(Array.from({ length: 501 }, (_, index) => source(`${index}.md`, "x")))).toThrow(ImportRefusedError);
  });

  it("uses a file's name when its title can't be used", () => {
    const plan = planImport([source("Notes.md", "# !!!\n\nx"), source("%%%.md", "y")]);
    expect(plan.pages.map(({ title }) => title)).toEqual(["Untitled", "Notes"]);
  });
});

describe("PDF", () => {
  it("never reads a file or fetches an address named in a document", async () => {
    for (const image of ["package.json", "C:/Windows/win.ini", "/etc/passwd", "https://w.example/a.png", "file:///etc/passwd"]) {
      await expect(renderPdf({ content: [{ image }], defaultStyle: { font: "NotoSans" } }), image).rejects.toThrow(/denied/);
      await expect(
        renderPdf({ content: [{ image: "x" }], images: { x: image }, defaultStyle: { font: "NotoSans" } }),
        image,
      ).rejects.toThrow(/denied/);
    }
  });

  it("draws pages with their text, a contents list and working links", async () => {
    const page = (id: string, title: string, content: PageContent, parentId: string | null = null): ExportedPage => ({
      ...exported(content, { links: { [OTHER]: "/spaces/s/pages/other" } }),
      id,
      title,
      path: "/x",
      spaceName: "Handbook",
      number: 2,
      publishedAt: new Date("2026-11-01T00:00:00Z"),
      publishedBy: "Ada",
      parentId,
    });
    const plan: ExportPlan = {
      pages: [
        page(ID, "Первая страница", doc(p(text("Hello Ελληνικά")), p(text("next", [{ type: "pageLink", attrs: { pageId: OTHER } }])), { type: "table", content: [{ type: "tableRow", content: [{ type: "tableHeader", attrs: { colspan: 2 }, content: [p(text("Merged"))] }] }, { type: "tableRow", content: [{ type: "tableCell", content: [p(text("L"))] }, { type: "tableCell", content: [p(text("R"))] }] }] }, { type: "diagram", attrs: { code: "graph TD; A-->B", description: "Flow" } })),
        page(OTHER, "Second", doc(p(text("web", [{ type: "link", attrs: { href: "https://w.example/" } }]))), ID),
      ],
      exportedAt: new Date("2026-11-27T00:00:00Z"),
      exportedBy: "Ada",
    };
    const definition = pdfDefinition(plan, {
      paper: "A4",
      tree: true,
      images: {},
      context: { page: (id) => (id === OTHER ? `#page-${OTHER}` : undefined), url: (path) => `https://docs.example${path}`, image: () => undefined },
    });
    const bytes = await renderPdf(definition);
    const sheets = await pdfText(bytes);
    // Monospaced text comes back in runs with spaces between them.
    const all = sheets.join("\n").replace(/\s+/g, " ");
    expect(sheets[0]).toContain("Contents");
    for (const words of ["Первая страница", "Hello Ελληνικά", "Merged", "Diagram (Mermaid source)", "graph TD; A-->B", "Second", "Handbook · Version 2, published 2026-11-01 by Ada"]) {
      expect(all).toContain(words);
    }
    const links = await pdfLinks(bytes);
    expect(links.urls).toContain("https://w.example/");
    expect(links.inside).toBeGreaterThan(0);
  });
});
