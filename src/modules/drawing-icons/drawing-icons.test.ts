import { zipSync } from "fflate";
import { describe, expect, it } from "vitest";

import { ZipRefusedError } from "@/modules/import-export/zip";

import { iconPlace, IconPackRefusedError, MAX_PACK_ICONS, readIconPack } from "./icon-pack-read";
import { iconTreeXml, readIconTree, type IconTree } from "./icon-tree";
import { classRules, cleanSvg } from "./svg-clean";

// Phase 22 D5, D8: uploaded SVG becomes a checked tree of shapes, or is refused.

const encode = (text: string) => new TextEncoder().encode(text);
const tree = (text: string): IconTree => {
  const cleaned = cleanSvg(text);
  if (!cleaned.ok) throw new Error(cleaned.problem);
  return cleaned.tree;
};
const problem = (text: string) => {
  const cleaned = cleanSvg(text);
  return cleaned.ok ? "kept" : cleaned.problem;
};
const flat = (value: IconTree) => JSON.stringify(value);

/** Written the way vendors' packs are: a class style, then shapes. */
const STYLED = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">
  <defs><style>.cls-1{fill:#8c4fff;}.cls-2{fill:#fff;fill-rule:evenodd}/* note */@media print{.cls-1{fill:red}}</style></defs>
  <title>Example service</title>
  <g id="Icon"><rect class="cls-1" width="64" height="64"/><path class="cls-2" d="M20 20h24v24H20z"/></g>
</svg>`;

/** With a gradient, as many cloud icons are drawn. */
const GRADIENT = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="18" height="18" viewBox="0 0 18 18">
  <defs>
    <linearGradient id="a" x1="9" y1="16" x2="9" y2="2" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#0078d4"/><stop offset="1" style="stop-color:#5ea0ef"/></linearGradient>
    <linearGradient id="b" xlink:href="#a" gradientTransform="rotate(90 9 9)"/>
  </defs>
  <path d="M1 1h16v16H1z" fill="url(#a)"/>
  <circle cx="9" cy="9" r="4" fill="url(#b)" opacity=".8"/>
</svg>`;

describe("cleaning SVG", () => {
  it("keeps shapes and class styles as attributes, and drops the rest", () => {
    const cleaned = tree(STYLED);
    expect(cleaned.viewBox).toEqual([0, 0, 64, 64]);
    expect(cleaned.nodes).toEqual([
      { name: "defs", attrs: {} },
      {
        name: "g",
        attrs: { id: "Icon" },
        children: [
          { name: "rect", attrs: { width: "64", height: "64", fill: "#8c4fff" } },
          { name: "path", attrs: { d: "M20 20h24v24H20z", fill: "#fff", "fill-rule": "evenodd" } },
        ],
      },
    ]);
    // The at-rule's color never reaches the icon.
    expect(flat(cleaned)).not.toContain("red");
    expect(flat(cleaned)).not.toContain("Example service");
  });

  it("keeps gradients, their references inside the icon, and inline styles", () => {
    const cleaned = tree(GRADIENT);
    expect(flat(cleaned)).toContain('"href":"#a"');
    expect(flat(cleaned)).toContain('"stop-color":"#5ea0ef"');
    expect(flat(cleaned)).toContain('"fill":"url(#a)"');
    expect(flat(cleaned)).toContain('"gradientTransform":"rotate(90 9 9)"');
  });

  it("keeps paint set on the root on a group around everything", () => {
    const cleaned = tree('<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 4h16"/></svg>');
    expect(cleaned.nodes).toEqual([
      { name: "g", attrs: { fill: "none", stroke: "currentColor", "stroke-width": "2" }, children: [{ name: "path", attrs: { d: "M4 4h16" } }] },
    ]);
  });

  it("reads the size when there is no view box", () => {
    expect(tree('<svg width="48px" height="32"><rect width="48" height="32"/></svg>').viewBox).toEqual([0, 0, 48, 32]);
  });

  it.each<[string, string]>([
    ["a script", '<svg viewBox="0 0 1 1"><script>alert(1)</script><rect width="1" height="1"/></svg>'],
    ["an event handler", '<svg viewBox="0 0 1 1" onload="alert(1)"><rect width="1" height="1" onclick="alert(1)"/></svg>'],
    ["foreign content", '<svg viewBox="0 0 1 1"><foreignObject><div xmlns="http://www.w3.org/1999/xhtml">x</div></foreignObject><rect width="1" height="1"/></svg>'],
    ["an image", '<svg viewBox="0 0 1 1"><image href="https://example.com/x.png"/><rect width="1" height="1"/></svg>'],
    ["a link", '<svg viewBox="0 0 1 1"><a href="javascript:alert(1)"><rect width="1" height="1"/></a><rect width="1" height="1"/></svg>'],
    ["use of something outside", '<svg viewBox="0 0 1 1"><use href="https://example.com/x.svg#a"/><rect width="1" height="1"/></svg>'],
    ["animation", '<svg viewBox="0 0 1 1"><rect width="1" height="1"><set attributeName="fill" to="url(javascript:x)"/></rect></svg>'],
    ["a reference outside", '<svg viewBox="0 0 1 1"><rect width="1" height="1" fill="url(https://example.com/x.svg#a)"/></svg>'],
    ["a script reference", '<svg viewBox="0 0 1 1"><rect width="1" height="1" fill="url(javascript:alert(1))"/></svg>'],
    ["a gradient from elsewhere", '<svg viewBox="0 0 1 1"><linearGradient id="g" href="https://example.com/x.svg#a"/><rect width="1" height="1"/></svg>'],
    ["a style reaching outside", '<svg viewBox="0 0 1 1"><style>@import url(https://example.com/x.css); .a{fill:url(https://example.com/x)}</style><rect class="a" width="1" height="1" style="background:url(https://example.com/y)"/></svg>'],
    ["a path holding markup", '<svg viewBox="0 0 1 1"><path d="M0 0&quot;/&gt;&lt;script&gt;"/><rect width="1" height="1"/></svg>'],
    ["a transform holding markup", '<svg viewBox="0 0 1 1"><g transform="scale(1)&quot; onload=&quot;x"><rect width="1" height="1"/></g></svg>'],
  ])("drops %s", (_name, text) => {
    const kept = flat(tree(text));
    for (const word of ["script", "alert", "onload", "onclick", "foreignObject", "image", "example.com", "javascript", "set", "use", "<", ">"]) {
      expect(kept).not.toContain(word);
    }
    expect(kept).toContain('"rect"');
  });

  it.each<[string, string, string]>([
    ["a document type with entities", '<!DOCTYPE svg [<!ENTITY a "aaaaaaaa">]><svg viewBox="0 0 1 1"><rect width="1" height="1"/></svg>', "unsafe"],
    ["an outside entity", '<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]><svg>&x;</svg>', "unsafe"],
    ["an unknown entity", '<svg viewBox="0 0 1 1"><rect width="1" height="1"/>&x;</svg>', "not-svg"],
    ["an instruction", '<svg viewBox="0 0 1 1"><?php echo 1; ?><rect width="1" height="1"/></svg>', "unsafe"],
    ["HTML", "<html><body><svg></svg></body></html>", "not-svg"],
    ["broken XML", '<svg viewBox="0 0 1 1"><rect>', "not-svg"],
    ["two roots", '<svg viewBox="0 0 1 1"><rect width="1" height="1"/></svg><svg/>', "not-svg"],
    ["no size", "<svg><rect width='1' height='1'/></svg>", "not-svg"],
    ["nothing drawn", '<svg viewBox="0 0 1 1"><defs><rect width="1" height="1"/></defs><script>x</script></svg>', "empty"],
    ["too many parts", `<svg viewBox="0 0 1 1">${'<rect width="1" height="1"/>'.repeat(3_001)}</svg>`, "too-complex"],
    ["too deep", `<svg viewBox="0 0 1 1">${"<g>".repeat(40)}<rect width="1" height="1"/>${"</g>".repeat(40)}</svg>`, "too-complex"],
    ["too large", `<svg viewBox="0 0 1 1"><path d="M${" 1".repeat(300_000)}"/></svg>`, "too-large"],
  ])("refuses %s", (_name, text, expected) => {
    expect(problem(text)).toBe(expected);
  });

  it("reads only simple class rules from styles", () => {
    expect([...classRules(".a,.b{fill:#000;stroke:red!important} #c{fill:#fff} .d .e{fill:#111} .f{behavior:url(x);opacity:.5}")]).toEqual([
      ["a", { fill: "#000", stroke: "red" }],
      ["b", { fill: "#000", stroke: "red" }],
      ["f", { opacity: ".5" }],
    ]);
  });
});

describe("a stored icon", () => {
  it("is checked again when read, and anything unexpected makes it unusable", () => {
    const stored = tree(GRADIENT);
    expect(readIconTree(JSON.parse(JSON.stringify(stored)))).toEqual(stored);
    const bad = (change: (copy: IconTree) => void) => {
      const copy = JSON.parse(JSON.stringify(stored)) as IconTree;
      change(copy);
      return readIconTree(copy);
    };
    expect(bad((copy) => (copy.nodes[1].attrs.onload = "x"))).toBeUndefined();
    expect(bad((copy) => (copy.nodes[1].attrs.fill = "url(javascript:x)"))).toBeUndefined();
    expect(bad((copy) => ((copy.nodes[1] as { name: string }).name = "script"))).toBeUndefined();
    expect(bad((copy) => (copy.viewBox[2] = 0))).toBeUndefined();
    expect(bad((copy) => Object.assign(copy, { svg: "<svg/>" }))).toBeUndefined();
    expect(readIconTree("<svg/>")).toBeUndefined();
  });

  it("is written for the PDF with every value escaped and its names prefixed", () => {
    const xml = iconTreeXml(tree(GRADIENT), { x: 10, y: 20, size: 36 }, "p-");
    expect(xml).toMatch(/^<g transform="translate\(10 20\) scale\(2\)">/);
    expect(xml).toContain('<linearGradient id="p-b" href="#p-a" gradientTransform="rotate(90 9 9)"/>');
    expect(xml).toContain('fill="url(#p-a)"');
    const hostile = { viewBox: [0, 0, 1, 1], nodes: [{ name: "path", attrs: { d: 'M0 0"/><script>', fill: "#000" } }] } as IconTree;
    expect(iconTreeXml(hostile, { x: 0, y: 0, size: 1 }, "")).not.toContain("<script>");
  });
});

describe("reading a pack", () => {
  const svg = (color: string) => encode(`<svg viewBox="0 0 8 8"><rect width="8" height="8" fill="${color}"/></svg>`);

  it("names icons by file and categories by folder, from a ZIP, leaving other files out", () => {
    const zip = zipSync({
      "Pack/Compute/Arch_Virtual-Machine_48.svg": svg("#f00"),
      "Pack/Compute/Arch_Virtual-Machine_48.png": new Uint8Array(600_000),
      "Pack/Storage/Bucket.svg": svg("#0f0"),
      "Pack/Storage/bucket.SVG": svg("#00f"),
      "Pack/Storage/Broken.svg": encode("<svg"),
      "Pack/Storage/Unsafe.svg": encode('<!DOCTYPE svg><svg viewBox="0 0 1 1"><rect width="1" height="1"/></svg>'),
      "__MACOSX/Pack/._Bucket.svg": encode("junk"),
      "README.pdf": new Uint8Array(10),
    });
    const read = readIconPack([{ name: "pack.zip", bytes: zip }]);
    expect(read.icons.map(({ category, name }) => `${category} | ${name}`)).toEqual([
      "Pack / Compute | Arch Virtual-Machine 48",
      "Pack / Storage | Bucket",
    ]);
    expect(read.skipped).toEqual([
      { path: "Pack/Storage/Broken.svg", reason: "not-svg" },
      { path: "Pack/Storage/Unsafe.svg", reason: "unsafe" },
      { path: "Pack/Storage/bucket.SVG", reason: "duplicate" },
    ]);
  });

  it("takes SVG files on their own too", () => {
    expect(readIconPack([{ name: "C:\\icons\\Queue.svg", bytes: svg("#000") }]).icons).toMatchObject([{ name: "Queue", category: "" }]);
  });

  it("refuses a pack with no icons, too many, or a ZIP bomb", () => {
    expect(() => readIconPack([{ name: "notes.txt", bytes: encode("hello") }])).toThrow(IconPackRefusedError);
    const many = Object.fromEntries(Array.from({ length: MAX_PACK_ICONS + 1 }, (_, index) => [`i${index}.svg`, svg("#000")]));
    expect(() => readIconPack([{ name: "many.zip", bytes: zipSync(many) }])).toThrow(IconPackRefusedError);
    const bomb = zipSync({ "big.svg": new Uint8Array(5_000_000) }, { level: 9 });
    expect(() => readIconPack([{ name: "bomb.zip", bytes: bomb }])).toThrow(ZipRefusedError);
  });

  it("keeps names to plain text", () => {
    expect(iconPlace("a\u0000b/c\u202Ed_e.svg")).toEqual({ name: "c d e", category: "a b" });
    expect(iconPlace(".svg").name).toBe("Icon");
  });
});
