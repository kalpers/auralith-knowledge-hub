import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { INSERT_ITEMS } from "@/components/editor/insert-items";
import { PageContent } from "@/components/page-content";
import { pageText } from "@/modules/search/search-rules";

import { parseContent, readContent } from "./content";
import { anchorOf, hasMacros, headingsOf, macroSummary } from "./macro-rules";
import type { MacroResult } from "./macros";

const ID = "7d0f6f0e-6f0c-4a53-9d8d-0a4f3cf7f1c1";
const doc = (...content: unknown[]) => ({ type: "doc", content });
const p = (value: string) => ({ type: "paragraph", content: [{ type: "text", text: value }] });
const heading = (level: number, value: string) => ({
  type: "heading",
  attrs: { level },
  content: [{ type: "text", text: value }],
});
const toc = (maxLevel = 3) => ({ type: "tableOfContents", attrs: { maxLevel } });
const children = (depth = 1) => ({ type: "childPages", attrs: { depth } });
const include = (pageId?: string) => ({ type: "includePage", attrs: pageId ? { pageId } : {} });
const byLabel = (labels: unknown, more: object = {}) => ({
  type: "labelPages",
  attrs: { labels, scope: "space", limit: 10, ...more },
});
const recent = (more: object = {}) => ({ type: "recentPages", attrs: { scope: "all", limit: 10, ...more } });
const files = { type: "fileList" };

describe("macro schema", () => {
  it("fills in defaults the editor always sends", () => {
    expect(
      parseContent(doc({ type: "tableOfContents" }, { type: "childPages" }, { type: "recentPages", attrs: { scope: null } }, { type: "labelPages" }, { type: "includePage", attrs: { pageId: null } })).content,
    ).toEqual([
      toc(3),
      children(1),
      { type: "recentPages", attrs: { scope: "space", limit: 10 } },
      { type: "labelPages", attrs: { labels: [], scope: "space", limit: 10 } },
      { type: "includePage", attrs: {} },
    ]);
  });

  it("isn't in version 4", () => {
    for (const block of [toc(), children(), include(ID), byLabel(["a"]), recent(), files]) {
      expect(() => readContent(doc(block), 4)).toThrow();
    }
  });

  it.each<[string, unknown]>([
    ["level 1 contents", toc(1)],
    ["level 5 contents", toc(5)],
    ["depth 4", children(4)],
    ["depth 0", children(0)],
    ["an include of a path", include("../x")],
    ["an include with an address", { type: "includePage", attrs: { pageId: ID, url: "https://x" } }],
    ["six labels", byLabel(["a", "b", "c", "d", "e", "f"])],
    ["a label with a space", byLabel(["a b"])],
    ["a label in capitals", byLabel(["How"])],
    ["a repeated label", byLabel(["a", "a"])],
    ["labels as text", byLabel("a")],
    ["a scope", recent({ scope: "everywhere" })],
    ["a limit of 0", recent({ limit: 0 })],
    ["a limit of 51", recent({ limit: 51 })],
    ["part of a limit", recent({ limit: 2.5 })],
    ["a file list of another page", { type: "fileList", attrs: { pageId: ID } }],
    ["content in a macro", { ...toc(), content: [p("x")] }],
    ["a macro in a table", { type: "table", content: [{ type: "tableRow", content: [{ type: "tableCell", content: [toc()] }] }] }],
    ["a macro in a panel", { type: "panel", attrs: { kind: "info" }, content: [toc()] }],
    ["a macro in a list", { type: "bulletList", content: [{ type: "listItem", content: [p("a"), toc()] }] }],
    ["a macro in a quote", { type: "blockquote", content: [toc()] }],
  ])("refuses %s", (_name, block) => {
    expect(() => parseContent(doc(block))).toThrow("not valid");
  });

  it("allows 20 macros and 5 includes", () => {
    expect(() => parseContent(doc(...Array.from({ length: 20 }, () => files)))).not.toThrow();
    expect(() => parseContent(doc(...Array.from({ length: 21 }, () => files)))).toThrow("not valid");
    expect(() => parseContent(doc(...Array.from({ length: 5 }, () => include(ID))))).not.toThrow();
    expect(() => parseContent(doc(...Array.from({ length: 6 }, () => include(ID))))).toThrow("not valid");
  });

  it("puts none of their results in search (C3)", () => {
    const content = parseContent(doc(p("own words"), include(ID), byLabel(["secret-label"]), recent()));
    expect(pageText(content, {}).text).toBe("own words");
    expect(hasMacros(content)).toBe(true);
    expect(hasMacros(parseContent(doc(p("a"))))).toBe(false);
  });
});

// Loading the menus at all shows a mistake in the order the module sets things up, without a browser.
it("offers every macro in the slash and insert menus", () => {
  for (const name of ["Table of contents", "Child pages", "Include page", "Pages by label", "Recently updated", "File list"]) {
    expect(INSERT_ITEMS.find((item) => item.label === name)?.keywords).toMatch(/^macro /);
  }
});

describe("headings and summaries", () => {
  it("anchors headings in any language, numbering repeats", () => {
    const content = parseContent(
      doc(heading(1, "Über uns"), heading(2, "Notes"), heading(2, "Notes"), heading(3, "!!!"), {
        type: "expand",
        attrs: { title: "" },
        content: [heading(2, "日本語")],
      }),
    );
    expect(headingsOf(content).map(({ id, level }) => [id, level])).toEqual([
      ["h-über-uns", 1],
      ["h-notes", 2],
      ["h-notes-2", 2],
      ["h-section", 3],
      ["h-日本語", 2],
    ]);
    expect(headingsOf(content, "i0-")[0].id).toBe("i0-h-über-uns");
    expect(anchorOf('"><script>')).toBe("h-script");
  });

  it("says what each macro is set to", () => {
    const [a, b, c, d, e, f] = parseContent(
      doc(toc(2), children(2), include(), byLabel(["x", "y"]), recent(), files),
    ).content as Parameters<typeof macroSummary>[0][];
    expect([a, b, c, d, e, f].map((macro) => macroSummary(macro))).toEqual([
      "Table of contents: headings to level 2",
      "Child pages: 2 levels",
      "Include page: no page chosen",
      "Pages by label: x, y, in this space, up to 10",
      "Recently updated: in all spaces, up to 10",
      "File list: this page's files",
    ]);
  });
});

describe("drawing macros", () => {
  const render = (value: unknown, macros?: MacroResult[]) =>
    renderToStaticMarkup(
      PageContent({ content: parseContent(value), links: {}, people: {}, embeds: {}, files: {}, macros }),
    );
  const at = new Date("2026-11-26T10:00:00Z");

  it("shows settings without results, as in drafts and comparisons", () => {
    const html = render(doc(children(2)));
    expect(html).toContain("Child pages: 2 levels");
    expect(html).toContain('role="note"');
  });

  it("links the table of contents to the headings", () => {
    const html = render(doc(toc(2), heading(1, "One"), heading(2, "Two"), heading(3, "Three")), [
      { type: "tableOfContents" },
    ]);
    expect(html).toContain('href="#h-one"');
    expect(html).toContain('id="h-one"');
    expect(html).toContain('href="#h-two"');
    expect(html).not.toContain('href="#h-three"');
  });

  it("lists results as text, never as HTML", () => {
    const html = render(doc(children(), recent(), files), [
      {
        type: "childPages",
        pages: [{ id: ID, title: "<b>Child</b>", path: "/spaces/s/pages/c", verification: "verified", children: [] }],
      },
      {
        type: "recentPages",
        pages: [{ id: ID, title: "Plan", path: "/p", spaceName: "Team", publishedAt: at, publishedBy: "Ann", verification: null }],
      },
      { type: "fileList", files: [{ fileId: ID, number: 2, name: "a.pdf", size: 2048, uploadedAt: at }] },
    ]);
    expect(html).toContain("&lt;b&gt;Child&lt;/b&gt;");
    expect(html).toContain("in Team, published 26 Nov 2026 by Ann");
    expect(html).toContain(`href="/api/files/${ID}/2?download"`);
    expect(html).toContain("2 KB");
  });

  it("shows a missing and a hidden page alike (D7)", () => {
    const html = render(doc(include(ID)), [{ type: "includePage", state: "missing" }]);
    expect(html).toContain("Not found or no access");
  });

  it("shows an included page with its own macros, one level deep", () => {
    const included = parseContent(doc(heading(1, "Inside"), include(ID), toc()));
    const html = render(doc(heading(1, "Inside"), include(ID)), [
      {
        type: "includePage",
        state: "shown",
        page: {
          id: ID,
          title: "Other",
          path: "/other",
          content: included,
          links: {},
          people: {},
          embeds: {},
          files: {},
          icons: {},
          macros: [
            { type: "includePage", state: "link", pageId: ID, title: "Third", path: "/third" },
            { type: "tableOfContents" },
          ],
        },
      },
    ]);
    expect(html).toContain('href="/other"');
    expect(html).toContain('href="/third"');
    // The host's heading and the included one have different anchors.
    expect(html).toContain('id="h-inside"');
    expect(html).toContain('id="i0-h-inside"');
    expect(html).toContain('href="#i0-h-inside"');
  });
});
