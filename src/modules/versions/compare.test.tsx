import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { Comparison as View } from "@/components/comparison";
import { readContent, type Block, type Inline, type PageContent } from "@/modules/pages/content";
import { SCHEMA_VERSION } from "@/modules/pages/schema-version";

import { compareContent, type Change, type Comparison, type InlineChange } from "./compare";

vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));

const ID = "7d0f6f0e-6f0c-4a53-9d8d-0a4f3cf7f1c1";
const OTHER = "3b0f6f0e-6f0c-4a53-9d8d-0a4f3cf7f1c2";
const FILE = "9c0f6f0e-6f0c-4a53-9d8d-0a4f3cf7f1c3";
const text = (value: string, ...marks: object[]) =>
  ({ type: "text", text: value, ...(marks.length && { marks }) }) as Inline;
const p = (...content: (Inline | string)[]) =>
  ({
    type: "paragraph",
    ...(content.length && { content: content.map((item) => (typeof item === "string" ? text(item) : item)) }),
  }) as Block;
const doc = (...content: unknown[]) => readContent({ type: "doc", content }, SCHEMA_VERSION);
const compare = (older: PageContent, newer: PageContent, titles = ["Title", "Title"]) =>
  compareContent({ title: titles[0], content: older }, { title: titles[1], content: newer });
const bold = { type: "bold" };

type Any = { type: string; attrs?: Record<string, unknown>; content?: Any[]; text?: string; marks?: { type: string }[] };
type AnyChange = { kind: string; node: Any; old: Any; inside: { type: string; parts: unknown[] } };

/** One side of a comparison, put back together from its parts. */
function side(changes: readonly unknown[], older: boolean): Any[] {
  return (changes as AnyChange[]).flatMap((change): Any[] => {
    if (change.kind === "added") return older ? [] : [change.node];
    if (change.kind === "removed") return older ? [change.node] : [];
    if (change.kind === "same") return [change.node];
    const shell = older ? change.old : change.node;
    const { inside } = change;
    if (inside.type === "inline") {
      return [{ ...shell, content: inlineSide(inside.parts as InlineChange[], older) as Any[] }];
    }
    if (inside.type === "lines") {
      const lines = (inside.parts as { kind: string; text: string }[]).filter(
        ({ kind }) => kind === "same" || kind === (older ? "removed" : "added"),
      );
      return [{ ...shell, content: [{ type: "text", text: lines.map((line) => line.text).join("\n") }] }];
    }
    return [{ ...shell, content: side(inside.parts, older) }];
  });
}

function inlineSide(parts: InlineChange[], older: boolean): Inline[] {
  return parts.flatMap((part) => {
    if (part.kind === "formatted") return older ? part.old : part.nodes;
    return part.kind === "same" || part.kind === (older ? "removed" : "added") ? part.nodes : [];
  });
}

/** Content in one form, however its text is split. Written apart from the code it checks. */
function plain(nodes: Any[]): unknown[] {
  const out: Record<string, unknown>[] = [];
  for (const node of nodes) {
    const marks = [...(node.marks ?? [])].map((mark) => JSON.stringify(mark)).sort().join();
    const last = out.at(-1);
    if (node.type === "text") {
      if (node.text === "") continue;
      if (last?.type === "text" && last.marks === marks) last.text = `${last.text as string}${node.text}`;
      else out.push({ type: "text", text: node.text, marks });
      continue;
    }
    const attrs = { ...node.attrs };
    if (node.type === "taskItem") delete attrs.id;
    out.push({ type: node.type, attrs, content: plain(node.content ?? []) });
  }
  return out;
}

function expectBothSides(result: Comparison, older: PageContent, newer: PageContent) {
  expect(plain(side(result.blocks, true))).toEqual(plain(older.content as Any[]));
  expect(plain(side(result.blocks, false))).toEqual(plain(newer.content as Any[]));
}

/** Compares both ways, and checks each. */
function check(older: PageContent, newer: PageContent): Comparison {
  expectBothSides(compare(newer, older), newer, older);
  const result = compare(older, newer);
  expectBothSides(result, older, newer);
  return result;
}

const kinds = (result: Comparison) => result.blocks.map(({ kind }) => kind);
const inlineKinds = (change: Change<Block>) =>
  change.kind === "changed" && change.inside.type === "inline"
    ? change.inside.parts.map((part) => [part.kind, part.nodes.map((node) => (node.type === "text" ? node.text : node.type)).join("")])
    : undefined;

const li = (...content: unknown[]) => ({ type: "listItem", content });
const cell = (value: string, attrs?: object) => ({ type: "tableCell", ...(attrs && { attrs }), content: [p(value)] });
const row = (...content: unknown[]) => ({ type: "tableRow", content });
const task = (value: string, attrs: object = {}) => ({ type: "taskItem", attrs: { checked: false, ...attrs }, content: [p(value)] });

/** Every block, with a way to make another of it. */
const samples: Record<string, (value: string) => unknown> = {
  paragraph: (v) => p(`${v} in a sentence`),
  heading: (v) => ({ type: "heading", attrs: { level: 2 }, content: [text(`${v} of the heading`)] }),
  bulletList: (v) => ({ type: "bulletList", content: [li(p("first one")), li(p(`second ${v} item`), { type: "bulletList", content: [li(p(v))] })] }),
  orderedList: (v) => ({ type: "orderedList", attrs: { start: 3 }, content: [li(p("first one")), li(p(`second ${v} item`))] }),
  taskList: (v) => ({ type: "taskList", content: [task("stays as it is"), task(`do the ${v} thing`)] }),
  blockquote: (v) => ({ type: "blockquote", content: [p("quoted words"), p(`more ${v} words`)] }),
  codeBlock: (v) => ({ type: "codeBlock", attrs: { language: "javascript" }, content: [text(`let a = 1;\nlet ${v} = 2;\nlet c = 3;`)] }),
  panel: (v) => ({ type: "panel", attrs: { kind: "info" }, content: [p("in a panel"), p(`more ${v} words`)] }),
  expand: (v) => ({ type: "expand", attrs: { title: "More" }, content: [p("hidden words"), p(`more ${v} words`)] }),
  columns: (v) => ({ type: "columns", attrs: { layout: "1-1" }, content: [{ type: "column", content: [p("left words")] }, { type: "column", content: [p(`right ${v} words`)] }] }),
  table: (v) => ({ type: "table", content: [row(cell("a"), cell("b")), row(cell("c"), cell(`the ${v} cell`))] }),
  embed: (v) => ({ type: "embed", attrs: { url: `https://example.com/${v}` } }),
  diagram: (v) => ({ type: "diagram", attrs: { code: `graph TD; a-->${v}`, description: "" } }),
  media: (v) => ({ type: "media", attrs: { fileId: FILE, number: 1, shown: "image", caption: v } }),
  canvas: (v) => ({
    type: "canvas",
    attrs: { id: "c1", layout: "free", description: "" },
    content: [{ type: "canvasShape", attrs: { id: "s1", kind: "rectangle", x: 0, y: 0, width: 120, height: 60, text: v } }],
  }),
};

const sampleDoc = (value: string) => doc(...Object.values(samples).map((make) => make(value)));

describe("comparing", () => {
  it("finds nothing changed in every kind of block", () => {
    const result = check(sampleDoc("same"), sampleDoc("same"));
    expect(result.changed).toBe(false);
    expect(new Set(kinds(result))).toEqual(new Set(["same"]));
  });

  it("finds the change inside every kind of block", () => {
    const [older, newer] = [sampleDoc("red"), sampleDoc("green")];
    const result = check(older, newer);
    const whole = ["embed", "diagram", "media", "canvas"];
    for (const name of Object.keys(samples)) {
      const found = result.blocks.filter(({ node }) => node.type === name).map(({ kind }) => kind);
      expect([name, found]).toEqual([name, whole.includes(name) ? ["removed", "added"] : ["changed"]]);
    }
    const html = renderToStaticMarkup(<View result={result} references={{ links: {}, people: {}, embeds: {}, files: {} }} />);
    expect(html.match(/<del[^>]*>/g)!.length).toBeGreaterThan(10);
    expect(html).toContain("quoted words");
    expect(html).not.toContain("undefined");
  });

  it("finds blocks added and removed", () => {
    const [one, two, three] = [p("The first is about apples"), p("12345 67890"), p("zzz qqq xxx")];
    expect(kinds(check(doc(one, three), doc(one, two, three)))).toEqual(["same", "added", "same"]);
    expect(kinds(check(doc(one, two, three), doc(three)))).toEqual(["removed", "removed", "same"]);
    expect(kinds(check(doc(one), doc(two)))).toEqual(["removed", "added"]);
  });

  it("shows a moved block as removed and added", () => {
    const [one, two] = [p("The first is about apples"), p("12345 67890")];
    expect(kinds(check(doc(one, two), doc(two, one))).sort()).toEqual(["added", "removed", "same"]);
  });

  it("compares words", () => {
    const [change] = check(doc(p("The quick brown fox")), doc(p("The quick red fox"))).blocks;
    expect(inlineKinds(change)).toEqual([["same", "The quick "], ["removed", "brown"], ["added", "red"], ["same", " fox"]]);
  });

  it.each([
    ["Japanese", "今日は天気がいいです", "今日は天気が悪いです"],
    ["Thai", "วันนี้อากาศดีมาก", "วันนี้อากาศแย่มาก"],
    ["emoji", "well done 👩‍👩‍👧 today", "well done 👩‍👩‍👦 today"],
  ])("compares words in %s", (_name, older, newer) => {
    const result = check(doc(p(older)), doc(p(newer)));
    expect(inlineKinds(result.blocks[0])![0][0]).toBe("same");
  });

  it("tells formatting from words, even inside a word", () => {
    const [change] = check(doc(p("one hello two")), doc(p("one he", text("llo", bold), " two"))).blocks;
    expect(inlineKinds(change)).toEqual([["same", "one "], ["formatted", "hello"], ["same", " two"]]);
    const link = { type: "link", attrs: { href: "https://example.com" } };
    const [linked] = check(doc(p(text("a"), text("b", link))), doc(p(text("a"), text("b")))).blocks;
    expect(inlineKinds(linked)!.map(([kind]) => kind)).toContain("formatted");
  });

  it("ignores how text is split, the order of marks, and task IDs", () => {
    const italic = { type: "italic" };
    expect(check(doc(p("ab", "cd")), doc(p("abcd"))).changed).toBe(false);
    expect(check(doc(p(text("a", bold, italic))), doc(p(text("a", italic, bold)))).changed).toBe(false);
    const list = (id: string) => ({ type: "taskList", content: [task("x", { id })] });
    expect(check(doc(list(ID)), doc(list(OTHER))).changed).toBe(false);
  });

  it.each([
    ["a heading's level", { type: "heading", attrs: { level: 2 }, content: [text("same words")] }, { type: "heading", attrs: { level: 3 }, content: [text("same words")] }],
    ["a paragraph made a heading", p("same words"), { type: "heading", attrs: { level: 3 }, content: [text("same words")] }],
    ["alignment", p("same words"), { ...p("same words"), attrs: { textAlign: "center" } }],
    ["a panel's kind", { type: "panel", attrs: { kind: "info" }, content: [p("same words")] }, { type: "panel", attrs: { kind: "error" }, content: [p("same words")] }],
    ["an expand's title", { type: "expand", attrs: { title: "a" }, content: [p("same words")] }, { type: "expand", attrs: { title: "b" }, content: [p("same words")] }],
    ["a list's start", { type: "orderedList", attrs: { start: 1 }, content: [li(p("same words"))] }, { type: "orderedList", attrs: { start: 2 }, content: [li(p("same words"))] }],
    ["code's language", { type: "codeBlock", content: [text("same")] }, { type: "codeBlock", attrs: { language: "javascript" }, content: [text("same")] }],
  ])("notices %s as formatting", (_name, older, newer) => {
    const [change] = check(doc(older), doc(newer)).blocks;
    expect(change).toMatchObject({ kind: "changed", settings: true });
  });

  it("notices a ticked task, its assignee and its date", () => {
    const list = (attrs: object) => doc({ type: "taskList", content: [task("same words", attrs)] });
    for (const attrs of [{ checked: true }, { assigneeId: ID }, { due: "2027-01-02" }]) {
      const result = check(list({}), list(attrs));
      const html = renderToStaticMarkup(<View result={result} references={{ links: {}, people: { [ID]: "Ann" }, embeds: {}, files: {} }} />);
      expect(html).toMatch(/<del[^>]*><span class="sr-only">Removed: <\/span>Not done<\/del>/);
    }
  });

  it("compares mentions, statuses and line breaks", () => {
    const mention = (userId: string): Inline => ({ type: "mention", attrs: { userId } });
    const status = (label: string, color: string) => ({ type: "status", attrs: { label, color } }) as Inline;
    const kindsIn = (a: Inline, b: Inline) => inlineKinds(check(doc(p("some words ", a)), doc(p("some words ", b))).blocks[0])!.map(([kind]) => kind);
    expect(kindsIn(mention(ID), mention(OTHER))).toEqual(["same", "removed", "added"]);
    expect(kindsIn(status("Done", "green"), status("Done", "red"))).toEqual(["same", "formatted"]);
    expect(kindsIn(status("Done", "green"), status("Late", "green"))).toEqual(["same", "removed", "added"]);
    check(doc(p("a", { type: "hardBreak" }, "b")), doc(p("a b")));
  });

  it("compares tables by row and cell, merged cells and added columns too", () => {
    const table = (...rows: unknown[]) => doc({ type: "table", content: rows });
    const base = [row(cell("name"), cell("age")), row(cell("Ann of Kent"), cell("31"))];
    const grown = check(table(...base), table(...base, row(cell("a whole new row"), cell("77")))).blocks[0];
    expect(grown.kind === "changed" && grown.inside.type === "nodes" && grown.inside.parts.map(({ kind }) => kind)).toEqual(["same", "same", "added"]);
    check(table(...base), table(row(cell("name"), cell("town"), cell("age")), row(cell("Ann of Kent"), cell("Dover"), cell("31"))));
    check(table(...base), table(row(cell("name and age", { colspan: 2 })), base[1]));
    check(table(...base), table(row(cell("name", { rowspan: 2 }), cell("age")), row(cell("31"))));
    check(table(...base), table({ type: "tableRow" }, base[1]));
    const colored = check(table(...base), table(row(cell("name", { color: "red" }), cell("age")), base[1]));
    expect(colored.changed).toBe(true);
  });

  it("compares code by line", () => {
    const code = (value: string) => doc({ type: "codeBlock", content: [text(value)] });
    const [change] = check(code("a\nb\nc"), code("a\nB\nc")).blocks;
    expect(change.kind === "changed" && change.inside).toEqual({
      type: "lines",
      parts: [{ kind: "same", text: "a" }, { kind: "removed", text: "b" }, { kind: "added", text: "B" }, { kind: "same", text: "c" }],
    });
  });

  it("compares titles", () => {
    const same = doc(p("x"));
    const result = compare(same, same, ["Old plan", "New plan"]);
    expect(result.changed).toBe(true);
    expect(result.title.map(({ kind }) => kind)).toEqual(["removed", "added", "same"]);
  });

  it("reads and compares every schema version", () => {
    const raw = { type: "doc", content: [{ type: "orderedList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "one" }] }] }] }, { type: "paragraph" }] };
    const versions = [1, 2, 3].map((number) => readContent(structuredClone(raw), number));
    for (const older of versions) for (const newer of versions) expect(compare(older, newer).changed).toBe(false);
  });

  it("escapes hostile text", () => {
    const hostile = "<script>alert(1)</script><img src=x onerror=alert(1)>";
    const result = check(doc(p("words here and there")), doc(p(`words here and ${hostile}`), { type: "codeBlock", content: [text(hostile)] }));
    const html = renderToStaticMarkup(<View result={result} references={{ links: {}, people: {}, embeds: {}, files: {} }} />);
    expect(html).not.toMatch(/<script|<img/);
  });
});

/** Repeatable random numbers. */
function random(seed: number) {
  let state = seed;
  return (limit: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * limit);
  };
}

it("rebuilds both sides of 300 random pairs", () => {
  const vocabulary = ["red", "green", "blue", "of", "the", "a", "42", "好", "x"];
  for (let seed = 1; seed <= 300; seed += 1) {
    const next = random(seed);
    const phrase = () => Array.from({ length: next(6) + 1 }, () => vocabulary[next(vocabulary.length)]).join(" ");
    const marked = () => p(phrase(), text(` ${phrase()}`, ...(next(2) ? [bold] : [])), ...(next(3) ? [] : [{ type: "hardBreak" } as Inline]));
    const block = (): unknown => {
      const names = Object.keys(samples);
      return next(3) ? marked() : samples[names[next(names.length)]](vocabulary[next(5)]);
    };
    const blocks = Array.from({ length: next(8) + 1 }, block);
    const changed = blocks.flatMap((item) => {
      switch (next(5)) {
        case 0:
          return [];
        case 1:
          return [item, block()];
        case 2:
          return [block()];
        default:
          return [item];
      }
    });
    check(doc(...blocks), doc(...changed, p("end")));
  }
});

describe("limits", () => {
  const long = (seed: number, size: number) => {
    const next = random(seed);
    let value = "";
    while (value.length < size) value += `${next(100_000).toString(36)} `;
    return value;
  };

  it("shows whole what is too long to compare, and says so", () => {
    const [older, newer] = [doc(p(long(1, 200_000))), doc(p(long(1, 200_000), "end"))];
    const result = compare(older, newer);
    expect(result.shortened).toBe(true);
    expectBothSides(result, older, newer);
  });

  it.each([
    ["similar", (index: number) => (index % 20 === 0 ? 2 : 1)],
    ["entirely different", () => 2],
  ])("compares two 1 MB pages that are %s in bounded time", (name, seedOf) => {
    const make = (seed: (index: number) => number) =>
      doc(...Array.from({ length: 2_000 }, (_, index) => p(long(index * 10 + seed(index), 500))));
    const [older, newer] = [make(() => 1), make(seedOf)];
    const started = performance.now();
    const result = compare(older, newer);
    const took = performance.now() - started;
    expect(result.shortened).toBe(name !== "similar");
    expectBothSides(result, older, newer);
    expect(took).toBeLessThan(5_000);
  });

  it("bounds one large block, one long line list and deep nesting", () => {
    const nest = (value: string, depth: number): unknown =>
      depth === 0 ? p(value) : { type: "blockquote", content: [nest(value, depth - 1)] };
    const lines = (seed: number) => ({ type: "codeBlock", content: [text(long(seed, 800_000).replaceAll(" ", "\n"))] });
    for (const [older, newer] of [
      [doc(nest(long(1, 100_000), 90)), doc(nest(long(2, 100_000), 90))],
      [doc(lines(1)), doc(lines(2))],
      [doc(p(long(1, 100_000))), doc(p(long(2, 100_000)))],
    ]) {
      const started = performance.now();
      expectBothSides(compare(older, newer), older, newer);
      expect(performance.now() - started).toBeLessThan(5_000);
    }
  });
});
