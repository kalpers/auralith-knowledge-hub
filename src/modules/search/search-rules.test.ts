import { describe, expect, it } from "vitest";

import { readContent, type PageContent } from "@/modules/pages/content";

import {
  EXCERPT,
  labelInput,
  MATCH_END,
  MATCH_START,
  MAX_INDEXED,
  MAX_QUERY,
  pageText,
  prefixQuery,
  queryText,
  rangeStart,
  splitExcerpt,
  splitLabels,
} from "./search-rules";

const PERSON = "11111111-1111-4111-8111-111111111111";
const FILE = "22222222-2222-4222-8222-222222222222";

const everything: PageContent = {
  type: "doc",
  content: [
    { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "Release plan" }] },
    {
      type: "paragraph",
      content: [
        { type: "text", text: "Ask " },
        { type: "mention", attrs: { userId: PERSON } },
        { type: "hardBreak" },
        { type: "status", attrs: { label: "Blocked", color: "red" } },
      ],
    },
    { type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "first" }] }] }] },
    { type: "codeBlock", content: [{ type: "text", text: "const answer = 42;" }] },
    { type: "expand", attrs: { title: "Details" }, content: [{ type: "paragraph", content: [{ type: "text", text: "hidden" }] }] },
    { type: "diagram", attrs: { code: "graph TD; secretnode", description: "" } },
    { type: "embed", attrs: { url: "https://video.example/secretaddress" } },
    { type: "media", attrs: { fileId: FILE, number: 1, shown: "image", caption: "Team photo", alt: "Six people" } },
    {
      type: "table",
      content: [{ type: "tableRow", content: [
        { type: "tableCell", content: [{ type: "paragraph", content: [{ type: "text", text: "left" }] }] },
        { type: "tableCell", content: [{ type: "paragraph", content: [{ type: "text", text: "right" }] }] },
      ] }],
    },
  ],
};

describe("pageText", () => {
  it("reads what people see, with mentioned people by name, and leaves out diagram code and embeds", () => {
    const { text, namedUserIds } = pageText(everything, { [PERSON]: "Robin Shaw" });
    for (const part of ["Release plan", "Ask Robin Shaw", "Blocked", "first", "const answer = 42;", "Details", "hidden", "Team photo", "Six people", "left right"]) {
      expect(text).toContain(part);
    }
    expect(text).not.toContain("secretnode");
    expect(text).not.toContain("secretaddress");
    expect(namedUserIds).toEqual([PERSON]);
    // Blocks are apart, so words never run together.
    expect(text).not.toMatch(/planAsk|leftright/);
  });

  it("reads every stored schema version", () => {
    const old = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "From version one" }] }] };
    for (const version of [1, 2, 3, 4]) {
      expect(pageText(readContent(old, version), {}).text).toBe("From version one");
    }
  });

  it("drops control characters, including the excerpt markers, and keeps a limit", () => {
    const content: PageContent = {
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: `a${MATCH_START}b${MATCH_END}c\u0000d` }] }],
    };
    expect(pageText(content, {}).text).toBe("a b c d");
    const long: PageContent = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "x".repeat(MAX_INDEXED + 10) }] }] };
    expect([...pageText(long, {}).text]).toHaveLength(MAX_INDEXED);
  });
});

describe("labels", () => {
  it("are lowercase letters in any language, digits, - and _", () => {
    expect(labelInput.parse(" Release-Notes ")).toBe("release-notes");
    expect(labelInput.parse("Ünïcode_ok")).toBe("ünïcode_ok");
    expect(labelInput.parse("日本語")).toBe("日本語");
    expect(labelInput.parse("ｆｕｌｌ")).toBe("full");
    for (const bad of ["", "two words", "x".repeat(51), "<script>", "a.b", "a/b", "'", "a\u0000"]) {
      expect(labelInput.safeParse(bad).success).toBe(false);
    }
  });

  it("can be typed together", () => {
    expect(splitLabels("one, Two  three,one")).toEqual(["one", "two", "three"]);
    expect(splitLabels("   ")).toEqual([]);
    expect(() => splitLabels("good bad!")).toThrow();
  });
});

describe("queries", () => {
  it("are cleaned and limited, and blank ones are nothing", () => {
    expect(queryText("  two\n\twords ")).toBe("two words");
    expect(queryText("\u0000")).toBe("");
    expect([...queryText("x".repeat(1000))]).toHaveLength(MAX_QUERY);
  });

  it("make quick-find prefixes from letters and digits only, whatever is typed", () => {
    expect(prefixQuery("Rel pla")).toBe("'rel':* & 'pla':*");
    expect(prefixQuery("it's")).toBe("'it':* & 's':*");
    expect(prefixQuery("') | (!x:*")).toBe("'x':*");
    expect(prefixQuery("café 日本")).toBe("'café':* & '日本':*");
    expect(prefixQuery("  ")).toBeUndefined();
    expect(prefixQuery("!!!")).toBeUndefined();
    for (const hostile of ["\\", "'\\''", "a''b", "x:*&|!()<->"]) {
      expect(prefixQuery(hostile) ?? "").not.toMatch(/\\|''/);
    }
  });
});

describe("excerpts", () => {
  it("split into matched and plain parts", () => {
    expect(splitExcerpt(`The ${MATCH_START}plan${MATCH_END} is ${MATCH_START}ready${MATCH_END}.`)).toEqual([
      { text: "The ", match: false },
      { text: "plan", match: true },
      { text: " is ", match: false },
      { text: "ready", match: true },
      { text: ".", match: false },
    ]);
  });

  it("carry no markup, and stop at the limit", () => {
    const parts = splitExcerpt(`<b>${"y".repeat(500)}</b>`);
    const text = parts.map((part) => part.text).join("");
    expect(text.startsWith("<b>")).toBe(true);
    expect([...text]).toHaveLength(EXCERPT + 1);
    expect(text.endsWith("…")).toBe(true);
  });
});

it("date ranges start in the past", () => {
  const now = new Date("2026-11-26T12:00:00Z");
  expect(rangeStart("any", now)).toBeUndefined();
  expect(rangeStart("day", now)?.toISOString()).toBe("2026-11-25T12:00:00.000Z");
  expect(rangeStart("week", now)?.toISOString()).toBe("2026-11-19T12:00:00.000Z");
});
