import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { getSchema } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";

import { fillDocument, readDocument } from "@/modules/collaboration/live-document";
import { notificationEmail, notificationText } from "@/modules/notifications/notification-text";
import { parseContent, readContent, SCHEMA_VERSION, type PageContent } from "@/modules/pages/content";
import { editorExtensions } from "@/modules/pages/editor-extensions";

import {
  ATOM,
  blockText,
  editorBlocks,
  findAnchor,
  isAnchorIn,
  markedThreads,
  quoteAt,
  textblocks,
  withAnchors,
  withoutCommentMarks,
} from "./anchors";
import { commentText, mentionedIn, parseCommentBody } from "./comment-content";
import { mayReadThread } from "./visible";

const A = "7d0f6f0e-6f0c-4a53-9d8d-0a4f3cf7f1c1";
const B = "00000000-0000-4000-8000-000000000000";
const PERSON = "11111111-1111-4111-8111-111111111111";
const comment = (threadId: string) => ({ type: "comment", attrs: { threadId } });
const text = (value: string, ...marks: unknown[]) =>
  marks.length ? { type: "text", text: value, marks } : { type: "text", text: value };
const p = (...content: unknown[]) => ({ type: "paragraph", content });
const doc = (...content: unknown[]) => parseContent({ type: "doc", content });
const mention = { type: "mention", attrs: { userId: PERSON } };

describe("schema version 4", () => {
  it("allows threads to overlap, each once, and nothing else", () => {
    const content = doc(p(text("a", comment(A), comment(B), { type: "bold" })));
    expect(readContent(content, SCHEMA_VERSION)).toEqual(content);
    expect(() => doc(p(text("a", comment(A), comment(A))))).toThrow();
    expect(() => doc(p(text("a", { type: "comment", attrs: { threadId: "../x" } })))).toThrow();
    expect(() => doc(p(text("a", { type: "comment", attrs: { threadId: A, by: PERSON } })))).toThrow();
    const many = Array.from({ length: 21 }, (_, index) =>
      comment(`7d0f6f0e-6f0c-4a53-9d8d-${String(index).padStart(12, "0")}`),
    );
    expect(() => doc(p(text("a", ...many)))).toThrow();
    expect(() => doc(p(text("a", ...many.slice(1))))).not.toThrow();
  });

  it("keeps version 3 as it was, without comments", () => {
    const plain = doc(p(text("a", { type: "bold" })));
    expect(readContent(plain, 3)).toEqual(plain);
    expect(() => readContent(doc(p(text("a", comment(A)))), 3)).toThrow();
    const source = readFileSync("src/modules/pages/content-v3.ts", "utf8").replaceAll("\r\n", "\n");
    expect(createHash("sha256").update(source).digest("hex")).toMatchSnapshot();
  });

  it("matches the editor, and overlapping threads survive the live document", () => {
    const content = doc(
      p(text("one "), text("two", comment(A)), text(" three", comment(A), comment(B))),
      { type: "heading", attrs: { level: 2 }, content: [text("head", comment(B))] },
    );
    const schema = getSchema(editorExtensions);
    expect(parseContent(schema.nodeFromJSON(content).toJSON())).toEqual(content);
    const document = new Y.Doc();
    fillDocument(document, "Title", content);
    const loaded = new Y.Doc();
    Y.applyUpdate(loaded, Y.encodeStateAsUpdate(document));
    const read = readDocument(loaded)!;
    expect(markedThreads(read)).toEqual(markedThreads(content));
  });
});

describe("anchors", () => {
  const content = doc(
    p(text("Hello "), mention, text(" world"), { type: "hardBreak" }, text("again")),
    { type: "bulletList", content: [{ type: "listItem", content: [p(text("item text"))] }] },
    { type: "codeBlock", content: [{ type: "text", text: "code" }] },
    { type: "heading", attrs: { level: 1 }, content: [text("Title "), text("code", { type: "code" })] },
  );

  it("counts places as the editor does, in the same blocks", () => {
    expect(textblocks(content).map(blockText)).toEqual([`Hello ${ATOM} world\nagain`, "item text", "Title code"]);
    const node = getSchema(editorExtensions).nodeFromJSON(content);
    const blocks = editorBlocks(node);
    expect(blocks.map(({ text: value }) => value)).toEqual(textblocks(content).map(blockText));
    // A place in a block is the same position in the editor.
    const found = findAnchor(blocks, { block: 1, from: 0, to: 4, text: "item text" })!;
    expect(node.textBetween(found.from, found.to)).toBe("item");
  });

  it("checks a reader's selection against the version", () => {
    expect(isAnchorIn(content, { block: 0, from: 0, to: 5 })).toBe(true);
    expect(quoteAt(content, { block: 0, from: 0, to: 13 })).toBe("Hello world");
    for (const bad of [
      { block: 9, from: 0, to: 1 },
      { block: 0, from: 3, to: 3 },
      { block: 0, from: 0, to: 99 },
      { block: 0, from: 6, to: 7 },
    ]) {
      expect(isAnchorIn(content, bad), JSON.stringify(bad)).toBe(false);
    }
  });

  it("marks an anchor's text, leaving inline code and people unmarked", () => {
    const marked = withAnchors(content, [
      { threadId: A, block: 0, from: 3, to: 9 },
      { threadId: B, block: 2, from: 0, to: 10 },
    ]);
    parseContent(marked);
    expect(markedThreads(marked)).toEqual(new Map([[A, "lo w"], [B, "Title"]]));
    expect(blockText(textblocks(marked)[0])).toBe(blockText(textblocks(content)[0]));
    expect(markedThreads(withoutCommentMarks(marked)).size).toBe(0);
    expect(textblocks(withoutCommentMarks(marked)).map(blockText)).toEqual(textblocks(content).map(blockText));
    expect(withAnchors(content, [])).toBe(content);
  });

  it("joins a thread's text across blocks, and a quote is one plain line", () => {
    const marked = doc(p(text("first", comment(A))), p(text("sec\n\u0007ond", comment(A))));
    expect(markedThreads(marked).get(A)).toBe("first sec ond");
    expect(quoteAt(doc(p(text("x".repeat(600)))), { block: 0, from: 0, to: 600 })).toHaveLength(500);
  });

  it("finds a reader's text in a changed draft, or gives up", () => {
    const anchor = { block: 0, from: 4, to: 9, text: "the quick fox" };
    const at = (pos: number, value: string) => ({ pos, text: value });
    expect(findAnchor([at(0, "the quick fox")], anchor)).toEqual({ from: 5, to: 10 });
    // Moved below a new block.
    expect(findAnchor([at(0, "new"), at(10, "the quick fox")], anchor)).toEqual({ from: 15, to: 20 });
    // Its block changed, but the text is there once.
    expect(findAnchor([at(0, "a quick dog")], anchor)).toEqual({ from: 3, to: 8 });
    expect(findAnchor([at(0, "quick quick")], anchor)).toBeUndefined();
    expect(findAnchor([at(0, "gone")], anchor)).toBeUndefined();
    expect(findAnchor([at(0, "a quick"), at(20, "quick b")], anchor)).toBeUndefined();
  });
});

describe("comment bodies", () => {
  const body = (...content: unknown[]) => ({ type: "doc", content });

  it("accepts what D1 allows, as the editor sends it", () => {
    const value = body(
      { type: "paragraph", content: [text("a", { type: "bold" }, { type: "italic" }), mention, { type: "hardBreak" }] },
      { type: "paragraph", content: [text("site", { type: "link", attrs: { href: "https://example.com" } })] },
      { type: "paragraph", content: [text("page", { type: "pageLink", attrs: { pageId: A } })] },
      { type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [text("x", { type: "strike" })] }] }] },
      { type: "orderedList", attrs: { start: 3, type: null }, content: [{ type: "listItem", content: [{ type: "paragraph", content: [text("y", { type: "code" })] }] }] },
      { type: "codeBlock", attrs: { language: null }, content: [{ type: "text", text: "const a = 1;" }] },
    );
    const parsed = parseCommentBody(value);
    expect(parsed.content[4]).toEqual({
      type: "orderedList",
      attrs: { start: 3 },
      content: [{ type: "listItem", content: [{ type: "paragraph", content: [text("y", { type: "code" })] }] }],
    });
    expect(parseCommentBody(parsed)).toEqual(parsed);
    expect(mentionedIn(parsed)).toEqual([PERSON]);
    expect(commentText(parsed)).toBe("a site page x y const a = 1;");
  });

  it.each([
    ["nothing", body({ type: "paragraph" })],
    ["only spaces", body({ type: "paragraph", content: [text("   ")] })],
    ["a heading", body({ type: "heading", attrs: { level: 1 }, content: [text("a")] })],
    ["an image", body({ type: "media", attrs: { fileId: A, number: 1, shown: "image" } })],
    ["a table", body({ type: "table", content: [] })],
    ["HTML", body({ type: "paragraph", content: [{ type: "html", text: "<script>" }] })],
    ["a script link", body({ type: "paragraph", content: [text("a", { type: "link", attrs: { href: "javascript:alert(1)" } })] })],
    ["both links", body({ type: "paragraph", content: [text("a", { type: "link", attrs: { href: "https://a.example" } }, { type: "pageLink", attrs: { pageId: A } })] })],
    ["text color", body({ type: "paragraph", content: [text("a", { type: "textColor", attrs: { color: "red" } })] })],
    ["a comment mark", body({ type: "paragraph", content: [text("a", comment(A))] })],
    ["a bad person", body({ type: "paragraph", content: [{ type: "mention", attrs: { userId: "me" } }] })],
    ["extra keys", { type: "doc", content: [{ type: "paragraph", content: [text("a")] }], html: "<b>" }],
    ["a null character", body({ type: "paragraph", content: [text("a\u0000")] })],
    ["broken text", body({ type: "paragraph", content: [text("\ud800")] })],
    ["too much text", body({ type: "paragraph", content: [text("x".repeat(10_001))] })],
    ["a list starting with code", body({ type: "bulletList", content: [{ type: "listItem", content: [{ type: "codeBlock" }] }] })],
    ["deep nesting", JSON.parse(`${'{"type":"doc","content":['.repeat(1)}${'{"type":"bulletList","content":[{"type":"listItem","content":[{"type":"paragraph","content":[{"type":"text","text":"a"}]},'.repeat(25)}{"type":"paragraph"}${"]}]}".repeat(25)}]}`)],
    ["not a document", "hello"],
  ])("refuses %s", (_, value) => {
    expect(() => parseCommentBody(value)).toThrow();
  });

  it("allows a comment that is only a mention, and long text up to the limit", () => {
    expect(() => parseCommentBody(body({ type: "paragraph", content: [mention] }))).not.toThrow();
    expect(() => parseCommentBody(body({ type: "paragraph", content: [text("x".repeat(10_000))] }))).not.toThrow();
  });

  it("shortens text for a notice", () => {
    const long = parseCommentBody(body({ type: "paragraph", content: [text("word ".repeat(100))] }));
    expect([...commentText(long, 200)]).toHaveLength(200);
    expect(commentText(long, 200).endsWith("…")).toBe(true);
  });
});

describe("who reads a thread (D3)", () => {
  const reader = new Set(["page.view", "page.comment"] as const);
  const editor = new Set(["page.view", "page.edit"] as const);
  const none = new Set<never>();
  const thread = (values: object) => ({ kind: "inline" as const, startedOn: "draft" as const, markedVersion: null, ...values });

  it.each([
    ["a page comment", { kind: "page", startedOn: null }, true],
    ["a reader's thread on a version", { startedOn: "version" }, true],
    ["a draft thread never published", {}, false],
    ["a draft thread a version marks", { markedVersion: 3 }, true],
  ] as const)("%s", (_, values, readers) => {
    expect(mayReadThread(thread(values), reader)).toBe(readers);
    expect(mayReadThread(thread(values), editor)).toBe(true);
    expect(mayReadThread(thread(values), none)).toBe(false);
  });
});

describe("notices about comments", () => {
  const notice = { actor: "Ann\nLee", requester: null, title: "Plan <b>", spaceName: "Space" };
  const links = { page: "https://docs.example/p#comment-1", choices: "https://docs.example/c" };

  it("say what happened, and never hold the comment", () => {
    expect(notificationText({ ...notice, kind: "reply" })).toBe("Ann Lee replied to a comment thread on Plan <b>");
    expect(notificationText({ ...notice, kind: "comment" })).toBe("Ann Lee commented on Plan <b>");
    expect(notificationText({ ...notice, kind: "mention", commentId: A })).toBe("Ann Lee mentioned you in a comment on Plan <b>");
    expect(notificationText({ ...notice, kind: "mention" })).toBe("Ann Lee mentioned you on Plan <b>");
    const email = notificationEmail({ ...notice, kind: "reply", note: null, excerpt: "secret words" } as never, links);
    expect(email.text).not.toContain("secret");
    expect(email.text).toContain(links.page);
  });
});

it("leaves the content type alone", () => {
  const value: PageContent = doc(p(text("a")));
  expect(withoutCommentMarks(value)).toEqual(value);
});
