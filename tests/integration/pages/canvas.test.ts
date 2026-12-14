import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";

import { getDatabase } from "@/db";
import { searchEntries } from "@/db/schema";
import type { FileStorageService } from "@/infrastructure/files/file-storage";
import { readDocument } from "@/modules/collaboration/live-document";
import { CONTENT_FIELD } from "@/modules/collaboration/live-protocol";
import { exportPages } from "@/modules/import-export/exports";
import { parseContent, readContent, type Canvas, type PageContent } from "@/modules/pages/content";
import { copyPage, createPage, getPage } from "@/modules/pages/pages";
import type { Actor } from "@/modules/permissions/authorize";
import { createTemplate, getTemplate, updateTemplate } from "@/modules/templates/templates";
import { restoreVersion } from "@/modules/versions/restore";
import { compareVersions, getVersion } from "@/modules/versions/versions";

import { actorFor, createUser } from "../../helpers/accounts";
import { testDisk } from "../../helpers/files";
import { connect, startServer, stopAll } from "../../helpers/live";
import { pdfText } from "../../helpers/pdf-text";
import { draftRow, key, makePage, pageRow, publish, restrict, write } from "../../helpers/pages";
import { createSbuRow, createSpaceRow, grant } from "../../helpers/spaces";

// Drawings in pages (3.12, Phase 21): stored, read, kept in history and exported like any
// other block, with links to pages shown only to people who may view them (D10).

const db = () => getDatabase();
type Page = Awaited<ReturnType<typeof pageRow>>;

let storage: FileStorageService;
let editor: Actor;
let reader: Actor;
let spaceId: string;
let open: Page;
let hidden: Page;
const tag = randomUUID().slice(0, 8);
const titles = { open: `Runbook ${tag}`, hidden: `Secret plan ${tag}` };

const doc = (...content: unknown[]): PageContent => parseContent({ type: "doc", content });
const p = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
const shape = (id: string, text: string, extra: Record<string, unknown> = {}) => ({
  type: "canvasShape",
  attrs: { id, kind: "rounded", x: 0, y: 0, width: 160, height: 60, text, ...extra },
});
const line = (id: string, from: string, to: string, extra: Record<string, unknown> = {}) => ({
  type: "canvasLine",
  attrs: { id, from, to, ...extra },
});
const canvas = (description: string, ...content: unknown[]) => ({
  type: "canvas",
  attrs: { id: "c1", layout: "free", description },
  content,
});

/** A drawing with a link to a page anyone may view, one to a hidden page and one to no page. */
const drawing = (words = "zqxshape") =>
  canvas(
    "How a request is handled",
    shape("a", `Receive ${words}`),
    shape("b", "Check access", { x: 240, kind: "decision" }),
    shape("c", "Answer", { x: 480, kind: "terminal" }),
    line("l1", "a", "b", { text: "request" }),
    line("l2", "b", "c", { dash: "dashed" }),
  );

/** The drawing with its page links filled in. */
function linked(words?: string) {
  const made = drawing(words);
  const ids = [open.id, hidden.id, randomUUID()];
  (made.content.slice(0, 3) as { attrs: object }[]).forEach((item, index) => Object.assign(item.attrs, { pageId: ids[index] }));
  return made;
}

async function pageWith(content: PageContent): Promise<Page> {
  const page = await makePage(editor, spaceId, { title: `Drawing ${randomUUID()}` });
  await write(editor, page.id, content);
  await publish(editor, page.id);
  return pageRow(page.id);
}

async function read(actor: Actor, page: { slug: string }) {
  const result = await getPage(db(), actor, { spaceId, slug: page.slug });
  if (result.redirectTo !== undefined) throw new Error("Redirected");
  return result;
}

const canvasIn = (content: PageContent | undefined) => content?.content.find((block): block is Canvas => block.type === "canvas");
const pathOf = (page: Page) => `/spaces/${spaceId}/pages/${encodeURIComponent(page.slug)}`;

async function exported(actor: Actor, pageId: string, format: "markdown" | "pdf") {
  const result = await exportPages(db(), storage, actor, { pageId, tree: false, format, paper: "A4" });
  const parts: Uint8Array[] = [];
  for await (const part of result.body) parts.push(part);
  return new Uint8Array(Buffer.concat(parts));
}

beforeAll(async () => {
  storage = testDisk();
  const editorUser = await createUser({ name: "Dee Drawer" });
  const readerUser = await createUser({ name: "Rae Reader" });
  spaceId = (await createSpaceRow((await createSbuRow([], [editorUser])).id)).id;
  await grant(spaceId, { type: "user", id: editorUser.id }, "space.edit", "space.delete", "space.export");
  await grant(spaceId, { type: "user", id: readerUser.id }, "space.view", "space.export");
  [editor, reader] = await Promise.all([editorUser, readerUser].map(actorFor));
  open = await makePage(editor, spaceId, { title: titles.open });
  hidden = await makePage(editor, spaceId, { title: titles.hidden });
  await restrict(hidden, "view", [{ userId: editorUser.id }]);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await stopAll();
});

describe("a drawing", () => {
  it("is published as stored, and is found by its words", async () => {
    const page = await pageWith(doc(p("Before"), drawing(), p("After")));
    const shown = await read(reader, page);
    expect(canvasIn(shown.content)).toEqual(parseContent(doc(drawing())).content[0]);
    // Defaults are left out of what is stored.
    expect(JSON.stringify(shown.content)).not.toContain('"solid"');

    const [row] = await db()
      .select({ body: searchEntries.body })
      .from(searchEntries)
      .where(and(eq(searchEntries.pageId, page.id), eq(searchEntries.kind, "page")));
    for (const words of ["zqxshape", "Check access", "request", "How a request is handled"]) expect(row.body).toContain(words);
  });

  it("links to pages the reader may view, and treats hidden and missing pages alike", async () => {
    const page = await pageWith(doc(linked()));
    expect((await read(reader, page)).links).toEqual({ [open.id]: pathOf(open) });
    expect(Object.keys((await read(editor, page)).links).sort()).toEqual([open.id, hidden.id].sort());
  });

  it("keeps links filtered in history, comparison and included pages", async () => {
    const page = await pageWith(doc(linked("first")));
    await write(editor, page.id, doc(linked("second")));
    await publish(editor, page.id);
    const address = { spaceId, slug: page.slug };

    // Version 1 is the empty page.
    const first = await getVersion(db(), reader, { ...address, number: 2 });
    expect(first.references.links).toEqual({ [open.id]: pathOf(open) });
    expect(JSON.stringify(first)).toContain("Receive first");
    const compared = await compareVersions(db(), reader, { ...address, numbers: [2, 3] });
    expect(compared.references.links).toEqual({ [open.id]: pathOf(open) });
    // A changed drawing shows whole, old and new (D9).
    expect(JSON.stringify(compared)).toMatch(/Receive first[\s\S]*Receive second|Receive second[\s\S]*Receive first/);

    const host = await pageWith(doc({ type: "includePage", attrs: { pageId: page.id } }));
    const [included] = (await read(reader, host)).macros ?? [];
    if (included?.type !== "includePage" || included.state !== "shown") throw new Error("Not shown");
    expect(included.page.links).toEqual({ [open.id]: pathOf(open) });
  });

  it("is restored, copied and saved as a template whole", async () => {
    const page = await pageWith(doc(drawing("original")));
    await write(editor, page.id, doc(p("Drawing removed")));
    await publish(editor, page.id);
    await restoreVersion(db(), editor, { pageId: page.id, number: 2, note: null, confirmedUserIds: [], key: key() });
    const expected = canvasIn(doc(drawing("original")));
    expect(canvasIn((await read(reader, page)).content)).toEqual(expected);

    const copied = await copyPage(db(), editor, { pageId: page.id, parentId: null, withChildren: false, key: key() });
    const copy = await draftRow(copied.id);
    expect(canvasIn(readContent(copy.content, copy.schemaVersion))).toEqual(expected);

    const { id } = await createTemplate(db(), editor, {
      target: { scope: "space", spaceId },
      name: `Drawing ${randomUUID()}`,
      description: "",
      source: { from: "page", pageId: page.id },
    });
    expect(canvasIn((await getTemplate(db(), editor, id)).content)).toEqual(expected);
    const { id: fromTemplate } = await createPage(db(), editor, { spaceId, parentId: null, title: `From ${randomUUID()}`, template: { kind: "template", id } });
    const draft = await draftRow(fromTemplate);
    expect(canvasIn(readContent(draft.content, draft.schemaVersion))).toEqual(expected);
  });

  it("is refused with markup, extra fields or too many shapes", async () => {
    const name = `Refused ${randomUUID()}`;
    const { id } = await createTemplate(db(), editor, { target: { scope: "space", spaceId }, name, description: "", source: { from: "blank" } });
    const save = (content: unknown) =>
      updateTemplate(db(), editor, { templateId: id, version: 1, name, description: "", content: content as PageContent });
    const many = Array.from({ length: 501 }, (_, index) => shape(`s${index}`, "x"));
    for (const bad of [
      canvas("", shape("a", "x", { svg: "<svg onload=alert(1)>" })),
      canvas("", shape("a", "x", { kind: "script" })),
      canvas("", shape("a", "x"), shape("a", "y")),
      canvas("", ...many),
      { ...canvas(""), attrs: { id: "c1", layout: "free", description: "", style: "x" } },
    ]) {
      await expect(save({ type: "doc", content: [bad] })).rejects.toMatchObject({ code: "validation_failed" });
    }
  });
});

describe("exporting a drawing", () => {
  it("gives Markdown a Mermaid flowchart and the links the person may view", async () => {
    const page = await pageWith(doc(linked()));
    const text = Buffer.from(await exported(reader, page.id, "markdown")).toString("utf8");
    expect(text).toContain("```mermaid\nflowchart LR");
    expect(text).toContain("Receive zqxshape");
    // Linked pages are named by the shape's words.
    expect(text).toContain(`Linked pages: [Receive zqxshape](`);
    expect(text).toContain(open.slug);
    expect(text).not.toContain(hidden.slug);
    expect(text).not.toContain(hidden.id);
    // The editor, who may view both, is given both.
    expect(Buffer.from(await exported(editor, page.id, "markdown")).toString("utf8")).toContain(hidden.slug);
  });

  it("draws it in a PDF, with its words as text", async () => {
    const page = await pageWith(doc(linked()));
    const text = (await pdfText(await exported(reader, page.id, "pdf"))).join("\n").replace(/\s+/g, " ");
    for (const words of ["zqxshape", "Check access", "request", "How a request is handled"]) expect(text).toContain(words);
    // Only the shape linked to a page the reader may view is listed.
    expect(text).toContain("Linked pages: Receive zqxshape Exported");
  });
});

describe("editing a drawing together", () => {
  it("merges two people's changes to one shape, and publishes a line left without its shape", async () => {
    const otherUser = await createUser();
    await grant(spaceId, { type: "user", id: otherUser.id }, "space.edit");
    const other = await actorFor(otherUser);
    const page = await pageWith(doc(drawing()));
    const server = await startServer();
    const [first, second] = await Promise.all(
      [editor, other].map(async (actor) => (await connect(server, actor, page.id)).synced()),
    );
    const drawn = (client: typeof first) => {
      const body = client.document.getXmlFragment(CONTENT_FIELD);
      return body.toArray().find((item) => item instanceof Y.XmlElement && item.nodeName === "canvas") as Y.XmlElement;
    };
    const shapeIn = (client: typeof first, id: string) =>
      drawn(client).toArray().find((item) => (item as Y.XmlElement).getAttribute("id") === id) as Y.XmlElement;
    first.provider.disconnect();
    second.provider.disconnect();
    await Promise.all([first.wasClosed(), second.wasClosed()]);

    // One renames and moves a shape and deletes another, while the other recolors the first and
    // connects it to the deleted one.
    shapeIn(first, "a").setAttribute("text", "Renamed");
    shapeIn(first, "a").setAttribute("x", 40 as unknown as string);
    const deleted = drawn(first).toArray().findIndex((item) => (item as Y.XmlElement).getAttribute("id") === "c");
    drawn(first).delete(deleted, 1);
    shapeIn(second, "a").setAttribute("color", "green");
    const added = new Y.XmlElement("canvasLine");
    for (const [name, value] of Object.entries({ id: "l3", from: "a", to: "c", dash: "solid", arrows: "end" })) added.setAttribute(name, value);
    drawn(second).push([added]);

    await Promise.all([first.provider.connect(), second.provider.connect()]);
    await vi.waitFor(() => {
      expect(first.json).toBe(second.json);
      expect(first.json).toContain('"l3"');
    }, 8_000);
    const merged = canvasIn(readDocument(first.document)!)!;
    expect(merged.content?.find((item) => item.attrs.id === "a")?.attrs).toMatchObject({ text: "Renamed", x: 40, color: "green" });
    expect(merged.content?.some((item) => item.attrs.id === "c")).toBe(false);

    await first.sent();
    await second.sent();
    await vi.waitFor(async () => expect((await draftRow(page.id)).editorUserIds).toHaveLength(2), 5_000);
    await publish(editor, page.id);
    const published = canvasIn((await read(reader, page)).content)!;
    // The line to the deleted shape is kept, and simply not drawn (D4).
    expect(published.content?.find((item) => item.attrs.id === "l3")?.attrs).toEqual({ id: "l3", from: "a", to: "c" });
  }, 20_000);
});
