import { randomUUID } from "node:crypto";

import { afterEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";

vi.mock("@/config/env", () => ({
  getEnv: () => ({ APP_SECRET: Buffer.alloc(32, 7).toString("base64") }),
}));

import { contrast, readableTextOn } from "@/infrastructure/color/contrast";
import { EMPTY_CONTENT, MAX_CONTENT_BYTES, parseContent } from "@/modules/pages/content";
import { token } from "../../../tests/helpers/theme-tokens";

import { fillDocument, readDocument, readTitle, writeTitle } from "./live-document";
import { CONTENT_FIELD, EDITOR_COLORS, initialsOf, pickColor, readCanvasPresence, TITLE_FIELD } from "./live-protocol";
import { createLiveToken, readLiveToken } from "./live-tokens";

const connect = {
  use: "connect" as const,
  pageId: randomUUID(),
  generation: 1,
  schemaVersion: 1,
  userId: randomUUID(),
  sessionId: randomUUID(),
};

describe("live tokens", () => {
  afterEach(() => void vi.useRealTimers());

  it("hold their claims until they expire", () => {
    vi.useFakeTimers();
    const token = createLiveToken(connect);
    expect(readLiveToken("connect", token)).toEqual(connect);
    vi.advanceTimersByTime(59_000);
    expect(readLiveToken("connect", token)).toBeDefined();
    vi.advanceTimersByTime(1_000);
    expect(readLiveToken("connect", token)).toBeUndefined();
  });

  it("work for one use only", () => {
    const store = createLiveToken({ use: "store", pageId: connect.pageId });
    expect(readLiveToken("store", store)).toEqual({ use: "store", pageId: connect.pageId });
    expect(readLiveToken("connect", store)).toBeUndefined();
    expect(readLiveToken("store", createLiveToken(connect))).toBeUndefined();
  });

  it("are refused when altered", () => {
    const [payload, signature] = createLiveToken(connect).split(".");
    const other = Buffer.from(
      JSON.stringify({ claims: { ...connect, userId: randomUUID() }, expires: Date.now() + 9e9 }),
    ).toString("base64url");
    for (const token of [
      `${other}.${signature}`,
      `${payload}.${"A".repeat(43)}`,
      `${payload}.`,
      payload,
      `${payload}.${signature}.x`,
      "",
      "unused",
      "x".repeat(5000),
    ]) {
      expect(readLiveToken("connect", token)).toBeUndefined();
    }
  });
});

describe("initials and colors", () => {
  it.each([
    ["Pat Admin", "PA"],
    ["Mary Jane van Dyke", "MD"],
    ["cher", "C"],
    ["Élodie Ørsted", "ÉØ"],
    ["李 小龙", "李小"],
    ["(Bob) O'Neil", "BO"],
    ["  ", "?"],
    ["😀", "?"],
  ])("%s becomes %s", (name, initials) => {
    expect(initialsOf(name)).toBe(initials);
  });

  it("differ for as many editors as there are colors", () => {
    const taken: string[] = [];
    for (let count = 0; count < EDITOR_COLORS.length; count += 1) taken.push(pickColor(taken));
    expect(new Set(taken).size).toBe(EDITOR_COLORS.length);
    expect(EDITOR_COLORS).toContain(pickColor(taken));
    expect(pickColor(taken.slice(1))).toBe(taken[0]);
  });

  it("show against both modes' backgrounds and carry readable labels", () => {
    for (const color of EDITOR_COLORS) {
      // The editor and the editors' initials sit on the page or a raised surface.
      const editorBackgrounds = ["color-canvas", "color-raised"].map(token);
      for (const background of editorBackgrounds.flatMap(({ light, dark }) => [light, dark])) {
        expect(contrast(color, background), `${color} on ${background}`).toBeGreaterThanOrEqual(3);
      }
      expect(contrast(color, readableTextOn(color)), color).toBeGreaterThanOrEqual(4.5);
    }
  });
});

const text = (value: string, ...marks: unknown[]) =>
  marks.length ? { type: "text", text: value, marks } : { type: "text", text: value };
const paragraph = (...content: unknown[]) => ({ type: "paragraph", content });
const item = (...content: unknown[]) => ({ type: "listItem", content });
const doc = (...content: unknown[]) => parseContent({ type: "doc", content });

/** As stored and loaded again. */
function roundTrip(document: Y.Doc): Y.Doc {
  const loaded = new Y.Doc();
  Y.applyUpdate(loaded, Y.encodeStateAsUpdate(document));
  return loaded;
}

describe("presence in a drawing (Phase 21 D6)", () => {
  it("keeps only a drawing's name and the names selected in it", () => {
    expect(readCanvasPresence({ id: "c1", selected: ["a", "b_2"] })).toEqual({ id: "c1", selected: ["a", "b_2"] });
    expect(readCanvasPresence({ id: "c1", selected: [] })).toEqual({ id: "c1", selected: [] });
  });

  it.each([
    ["nothing", undefined],
    ["text", "c1"],
    ["a list", ["c1"]],
    ["another field", { id: "c1", selected: [], name: "Ann" }],
    ["a long name", { id: "x".repeat(41), selected: [] }],
    ["markup as a name", { id: "<b>", selected: [] }],
    ["markup selected", { id: "c1", selected: ["<img src=x>"] }],
    ["too much selected", { id: "c1", selected: Array.from({ length: 51 }, (_, index) => `s${index}`) }],
    ["selected as text", { id: "c1", selected: "a" }],
  ])("ignores %s", (_name, value) => {
    expect(readCanvasPresence(value)).toBeNull();
  });
});

describe("live documents", () => {
  it.each([
    ["nothing", EMPTY_CONTENT],
    ["text", doc(paragraph(text("a"), { type: "hardBreak" }, text("b 😀")))],
    [
      "marks",
      doc(
        paragraph(
          ...["bold", "italic", "underline", "strike"].map((type) => text(type, { type })),
          text("code", { type: "code" }),
        ),
      ),
    ],
    [
      "links",
      doc(
        paragraph(
          text("a", { type: "link", attrs: { href: "https://example.com/?a=1&b=2" } }),
          text("b", { type: "pageLink", attrs: { pageId: randomUUID() } }),
        ),
      ),
    ],
    [
      "headings",
      doc(
        ...[1, 2, 3, 4].map((level) => ({
          type: "heading",
          attrs: { level },
          content: [text("h")],
        })),
      ),
    ],
    [
      "lists",
      doc(
        {
          type: "bulletList",
          content: [
            item(paragraph(text("one")), {
              type: "bulletList",
              content: [item({ type: "paragraph" })],
            }),
          ],
        },
        { type: "orderedList", attrs: { start: 3 }, content: [item(paragraph(text("two")))] },
        { type: "orderedList", attrs: { start: 1 }, content: [item(paragraph(text("three")))] },
      ),
    ],
    [
      "blocks",
      doc(
        { type: "blockquote", content: [paragraph(text("q"))] },
        { type: "horizontalRule" },
        { type: "paragraph" },
      ),
    ],
  ])("keep %s exactly", (_name, content) => {
    const document = new Y.Doc();
    fillDocument(document, "Title", content);
    const loaded = roundTrip(document);
    expect(readDocument(loaded)).toEqual(content);
    expect(readTitle(loaded)).toBe("Title");
  });

  it("are empty before anything is typed", () => {
    expect(readDocument(new Y.Doc())).toEqual(EMPTY_CONTENT);
  });

  it("replace their title", () => {
    const document = new Y.Doc();
    fillDocument(document, "Old", EMPTY_CONTENT);
    writeTitle(document, "New");
    expect(readTitle(document)).toBe("New");
  });

  it("give a title PostgreSQL can store", () => {
    const document = new Y.Doc();
    document.getText(TITLE_FIELD).insert(0, `a\u0000b\ud800${"x".repeat(500)}`);
    const title = readTitle(document);
    expect(title).toHaveLength(200);
    expect(title.isWellFormed()).toBe(true);
    expect(title).not.toContain("\u0000");
  });

  const element = (
    name: string,
    attrs: Record<string, unknown> = {},
    ...children: (Y.XmlElement | Y.XmlText)[]
  ) => {
    const made = new Y.XmlElement(name);
    for (const [key, value] of Object.entries(attrs)) made.setAttribute(key, value as string);
    made.insert(0, children);
    return made;
  };
  const nested = (depth: number) => {
    let made = element("paragraph");
    for (let level = 0; level < depth; level += 1) made = element("blockquote", {}, made);
    return made;
  };
  const marked = (value: string, marks: Record<string, unknown>) => {
    const made = new Y.XmlText();
    made.insert(0, value, marks);
    return made;
  };

  it.each<[string, () => Y.XmlElement | Y.XmlText]>([
    ["an unknown node", () => element("script", {}, new Y.XmlText("alert(1)"))],
    ["raw HTML", () => element("html", { content: "<script>" })],
    ["an unknown attribute", () => element("paragraph", { onclick: "x" })],
    ["a bad heading level", () => element("heading", { level: "1" })],
    [
      "a script link",
      () => element("paragraph", {}, marked("x", { link: { href: "javascript:alert(1)" } })),
    ],
    ["an unknown mark", () => element("paragraph", {}, marked("x", { evil: {} }))],
    ["a mark with a wrong value", () => element("paragraph", {}, marked("x", { bold: "yes" }))],
    ["an empty list", () => element("bulletList")],
    ["text outside a block", () => new Y.XmlText("x")],
    [
      "a character PostgreSQL can't store",
      () => element("paragraph", {}, new Y.XmlText("a\u0000")),
    ],
    [
      "too much text",
      () => element("paragraph", {}, new Y.XmlText("x".repeat(MAX_CONTENT_BYTES))),
    ],
    ["too many levels", () => nested(150)],
  ])("are invalid with %s", (_name, make) => {
    const document = new Y.Doc();
    document.getXmlFragment(CONTENT_FIELD).insert(0, [make()]);
    expect(readDocument(document)).toBeUndefined();
  });

  it("are invalid with anything beside the title and text", () => {
    const document = new Y.Doc();
    fillDocument(document, "Title", EMPTY_CONTENT);
    document.getMap("hidden").set("a", "b");
    expect(readDocument(roundTrip(document))).toBeUndefined();
  });
});
