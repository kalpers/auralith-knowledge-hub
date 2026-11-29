import { randomUUID } from "node:crypto";
import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import { crc32, deflateSync } from "node:zlib";

import { and, count, eq, inArray, isNull, sql } from "drizzle-orm";
import { strToU8, unzipSync, zipSync } from "fflate";
import { beforeAll, describe, expect, it } from "vitest";

import { getDatabase } from "@/db";
import { auditEvents, files, fileVersions, outboxEvents, pageDrafts, pages, pageVersions, spaces, storedObjects } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import type { FileStorageService } from "@/infrastructure/files/file-storage";
import { exportPages, ExportTooLargeError, NothingToExportError, type ExportInput } from "@/modules/import-export/exports";
import { previewImport } from "@/modules/import-export/imports";
import { ZipRefusedError } from "@/modules/import-export/zip";
import { getDraft, getPage } from "@/modules/pages/pages";
import { trashPage } from "@/modules/pages/trash";
import type { PageContent } from "@/modules/pages/content";
import type { Actor } from "@/modules/permissions/authorize";
import { importPages, ImportClashError, ImportInvalidError, IMPORT_NOTE, type ImportInput } from "@/workflows/import-pages";

import { pdfText } from "../../helpers/pdf-text";
import { actorFor, createUser } from "../../helpers/accounts";
import { testDisk, upload } from "../../helpers/files";
import { key, makePage, pageRow, publish, restrict, write } from "../../helpers/pages";
import { createSbuRow, createSpaceRow, grant } from "../../helpers/spaces";

const db = () => getDatabase();

/** A real PNG, 2 by 2 pixels. */
function png(): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(2, 0);
  header.writeUInt32BE(2, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.from([0, 255, 0, 0, 0, 0, 255, 0, 0, 255, 0, 255, 0, 0]);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
const PNG = png();

let storage: FileStorageService;
let author: Actor;
let exporter: Actor;
let reader: Actor;
let outsider: Actor;
let spaceId: string;
let otherSpaceId: string;
let top: Awaited<ReturnType<typeof pageRow>>;
let child: Awaited<ReturnType<typeof pageRow>>;
let hidden: Awaited<ReturnType<typeof pageRow>>;
let draft: Awaited<ReturnType<typeof pageRow>>;
const titles = {
  top: `Handbook ${randomUUID().slice(0, 8)}`,
  child: `Setup ${randomUUID().slice(0, 8)}`,
  hidden: `Secret plans ${randomUUID().slice(0, 8)}`,
  underHidden: `Secret detail ${randomUUID().slice(0, 8)}`,
  draft: `Unfinished ${randomUUID().slice(0, 8)}`,
  underDraft: `Below unfinished ${randomUUID().slice(0, 8)}`,
  elsewhere: `Elsewhere ${randomUUID().slice(0, 8)}`,
};
const HIDDEN_WORDS = "hidden-words-never-exported";
const ELSEWHERE_WORDS = "words-from-a-space-without-export";

async function read(body: AsyncIterable<Uint8Array>): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  for await (const part of body) parts.push(part);
  return new Uint8Array(Buffer.concat(parts));
}

async function run(actor: Actor | null, input: Partial<ExportInput> & { pageId: string }) {
  const result = await exportPages(db(), storage, actor, { tree: false, format: "markdown", paper: "A4", ...input });
  return { ...result, bytes: await read(result.body) };
}

const textOf = (bytes: Uint8Array) => Buffer.from(bytes).toString("utf8");
const unzipText = (bytes: Uint8Array) =>
  Object.fromEntries(Object.entries(unzipSync(bytes)).map(([path, data]) => [path, textOf(data)]));

const doc = (...content: PageContent["content"]): PageContent => ({ type: "doc", content });
const para = (value: string, marks?: unknown[]) =>
  ({ type: "paragraph", content: [{ type: "text", text: value, ...(marks && { marks }) }] }) as PageContent["content"][number];

/**
 * How the test's own thread fared while the work ran: its longest wait to run anything, in
 * milliseconds, and how much of the time it was busy (D25).
 */
async function watchThread<T>(work: () => Promise<T>): Promise<{ result: T; took: number; longest: number; busy: number }> {
  const delay = monitorEventLoopDelay({ resolution: 10 });
  delay.enable();
  const before = performance.eventLoopUtilization();
  const started = performance.now();
  const result = await work();
  const took = performance.now() - started;
  const busy = performance.eventLoopUtilization(before).utilization;
  delay.disable();
  return { result, took, longest: delay.max / 1e6, busy };
}

async function code(work: Promise<unknown>): Promise<string> {
  try {
    await work;
    return "allowed";
  } catch (error) {
    if (error instanceof AppError) return error.code;
    throw error;
  }
}

beforeAll(async () => {
  storage = testDisk();
  const [authorUser, exporterUser, readerUser, outsiderUser] = await Promise.all([createUser(), createUser({ name: "Exporter Person" }), createUser(), createUser()]);
  const sbu = await createSbuRow();
  spaceId = (await createSpaceRow(sbu.id)).id;
  otherSpaceId = (await createSpaceRow(sbu.id)).id;
  await grant(spaceId, { type: "user", id: authorUser.id }, "space.edit", "space.delete", "space.export");
  await grant(spaceId, { type: "user", id: exporterUser.id }, "space.view", "space.export");
  await grant(spaceId, { type: "user", id: readerUser.id }, "space.view");
  await grant(otherSpaceId, { type: "user", id: authorUser.id }, "space.edit");
  await grant(otherSpaceId, { type: "user", id: exporterUser.id }, "space.view");
  [author, exporter, reader, outsider] = await Promise.all([authorUser, exporterUser, readerUser, outsiderUser].map(actorFor));

  top = await makePage(author, spaceId, { title: titles.top });
  child = await makePage(author, spaceId, { title: titles.child, parentId: top.id });
  hidden = await makePage(author, spaceId, { title: titles.hidden, parentId: top.id, published: false });
  await write(author, hidden.id, doc(para(HIDDEN_WORDS)));
  await publish(author, hidden.id);
  await makePage(author, spaceId, { title: titles.underHidden, parentId: hidden.id });
  draft = await makePage(author, spaceId, { title: titles.draft, parentId: top.id, published: false });
  await makePage(author, spaceId, { title: titles.underDraft, parentId: draft.id });
  const trashed = await makePage(author, spaceId, { title: `Trashed ${randomUUID()}`, parentId: top.id });
  await trashPage(db(), author, { pageId: trashed.id, expectedVersion: trashed.version });
  await restrict(hidden, "view", [{ userId: authorUser.id }]);
  const elsewhere = await makePage(author, otherSpaceId, { title: titles.elsewhere, published: false });
  await write(author, elsewhere.id, doc(para(ELSEWHERE_WORDS)));
  await publish(author, elsewhere.id);

  // The child shows a picture, links to its parent and to the hidden page, and includes a page
  // from a space the exporter may view but not export (C1).
  const picture = await upload(storage, author, child.id, PNG, { name: "diagram.png", place: "editor" });
  await write(
    author,
    child.id,
    doc(
      para("Back to top", [{ type: "pageLink", attrs: { pageId: top.id } }]),
      para("A secret link", [{ type: "pageLink", attrs: { pageId: hidden.id } }]),
      { type: "media", attrs: { fileId: picture.fileId, number: picture.number, shown: "image", alt: "The diagram" } },
      { type: "includePage", attrs: { pageId: elsewhere.id } },
      { type: "childPages", attrs: { depth: 1 } },
    ),
  );
  await publish(author, child.id);
});

describe("exporting", () => {
  it("exports a tree as Markdown with only what the person may export (D1, D2, D5, C1)", async () => {
    const result = await run(exporter, { pageId: top.id, tree: true });
    expect(result.name).toBe(`${titles.top}.zip`);
    const entries = unzipText(result.bytes);
    expect(Object.keys(entries).sort()).toEqual(
      [`${titles.top}.md`, `${titles.top}/${titles.child}.md`, `${titles.top}/${titles.underDraft}.md`, `${titles.top}/files/diagram.png`].sort(),
    );
    const all = Object.values(entries).join("\n");
    for (const secret of [titles.hidden, titles.underHidden, HIDDEN_WORDS, titles.draft, ELSEWHERE_WORDS]) expect(all).not.toContain(secret);
    const childText = entries[`${titles.top}/${titles.child}.md`];
    expect(childText).toContain(`[Back to top](../${encodeURIComponent(titles.top)}.md)`);
    // A hidden page's link keeps its text only (D8).
    expect(childText).toContain("A secret link");
    expect(childText).not.toContain(hidden.id);
    expect(childText).toContain("![The diagram](files/diagram.png)");
    expect(childText).toContain(`*This included page isn't part of the export:* [${titles.elsewhere}](`);
    expect(Buffer.from(unzipSync(result.bytes)[`${titles.top}/files/diagram.png`]).equals(PNG)).toBe(true);
  });

  it("shows everything to someone who may view it all", async () => {
    const entries = unzipText((await run(author, { pageId: top.id, tree: true })).bytes);
    const all = Object.values(entries).join("\n");
    expect(all).toContain(HIDDEN_WORDS);
    expect(Object.keys(entries)).toContain(`${titles.top}/${titles.hidden}/${titles.underHidden}.md`);
    // Included content is in the export for someone who may export its space too, here as a link
    // as the author can't export the other space either.
    expect(all).not.toContain(ELSEWHERE_WORDS);
  });

  it("exports one page without files as a Markdown file", async () => {
    const result = await run(exporter, { pageId: top.id });
    expect(result.name).toBe(`${titles.top}.md`);
    expect(result.contentType).toContain("text/markdown");
    expect(textOf(result.bytes).startsWith(`# ${titles.top}\n`)).toBe(true);
  });

  it("exports a tree as PDF without hidden pages (D7)", async () => {
    const result = await run(exporter, { pageId: top.id, tree: true, format: "pdf", paper: "LETTER" });
    expect(result.contentType).toBe("application/pdf");
    const text = (await pdfText(result.bytes)).join("\n");
    for (const shown of ["Contents", titles.top, titles.child, titles.underDraft, "Back to top", "Exporter Person"]) expect(text).toContain(shown);
    for (const secret of [titles.hidden, titles.underHidden, HIDDEN_WORDS, ELSEWHERE_WORDS, titles.draft]) expect(text).not.toContain(secret);
  });

  it("draws pictures in a PDF, and shows a damaged one by its name", async () => {
    const page = await makePage(author, spaceId);
    const good = await upload(storage, author, page.id, PNG, { name: "good.png", place: "editor" });
    const broken = await upload(storage, author, page.id, Buffer.concat([PNG.subarray(0, 40), Buffer.from("not the rest")]), { name: "broken.png", place: "editor" });
    expect(broken.kind).toBe("image/png");
    await write(
      author,
      page.id,
      doc(
        { type: "media", attrs: { fileId: good.fileId, number: 1, shown: "image" } },
        { type: "media", attrs: { fileId: broken.fileId, number: 1, shown: "image" } },
      ),
    );
    await publish(author, page.id);
    const result = await run(author, { pageId: page.id, format: "pdf" });
    const text = (await pdfText(result.bytes)).join("\n").replace(/\s+/g, " ");
    expect(text).toContain("File: broken.png");
    expect(text).not.toContain("good.png");
    expect(Buffer.from(result.bytes).includes(Buffer.from("/Subtype /Image"))).toBe(true);
  });

  it("draws a large PDF without holding up other requests (D25)", async () => {
    const long = await makePage(author, spaceId, { title: `Long ${randomUUID()}`, published: false });
    const text = "Words to fill the page, long enough to wrap over more than one line when drawn in a PDF. ".repeat(2);
    await write(author, long.id, doc(...Array.from({ length: 3_000 }, (_, index) => para(`${index} ${text}`))));
    await publish(author, long.id);
    const { result: pdf, took, longest, busy } = await watchThread(() => run(exporter, { pageId: long.id, format: "pdf" }));
    expect(textOf(pdf.bytes.subarray(0, 5))).toBe("%PDF-");
    expect(took).toBeGreaterThan(1_000);
    // pdfmake gives way often, so drawn here it holds the thread in short turns but keeps it
    // almost always busy (0.98 measured), slowing every other request.
    expect(longest).toBeLessThan(400);
    expect(busy).toBeLessThan(0.5);
  }, 60_000);

  it("audits each export with counts only (D10)", async () => {
    const requestId = randomUUID();
    await read((await exportPages(db(), storage, { ...exporter, requestId }, { pageId: top.id, tree: true, format: "markdown", paper: "A4" })).body);
    const [event] = await db().select().from(auditEvents).where(eq(auditEvents.requestId, requestId));
    expect(event).toMatchObject({ event: "pages.exported", targetId: top.id, details: { format: "markdown", tree: true, pages: 3, files: 1 } });
    expect(JSON.stringify(event)).not.toContain(titles.top);
  });

  it("refuses people without export, hidden pages and pages never published alike", async () => {
    expect(await code(run(reader, { pageId: top.id }))).toBe("forbidden");
    expect(await code(run(outsider, { pageId: top.id }))).toBe("not_found");
    expect(await code(run(exporter, { pageId: hidden.id }))).toBe("not_found");
    expect(await code(run(exporter, { pageId: randomUUID() }))).toBe("not_found");
    expect(await code(run(null, { pageId: top.id }))).toBe("unauthenticated");
    await expect(run(author, { pageId: draft.id })).rejects.toBeInstanceOf(NothingToExportError);
    // A tree whose top was never published starts with the pages below it.
    expect(Object.keys(unzipText((await run(author, { pageId: draft.id, tree: true })).bytes))).toEqual([`${titles.underDraft}.md`]);
  });

  it("works in an archived space, and not in one being deleted", async () => {
    const sbu = await createSbuRow();
    const space = await createSpaceRow(sbu.id);
    const owner = await createUser();
    await grant(space.id, { type: "user", id: owner.id }, "space.edit", "space.export");
    const actor = await actorFor(owner);
    const page = await makePage(actor, space.id);
    await db().update(spaces).set({ status: "archived", archivedAt: new Date() }).where(eq(spaces.id, space.id));
    expect(await code(run(actor, { pageId: page.id }))).toBe("allowed");
    await db()
      .update(spaces)
      .set({ status: "deleting", deletionRequestedAt: new Date(), deletionRequestedByUserId: owner.id })
      .where(eq(spaces.id, space.id));
    expect(await code(run(actor, { pageId: page.id }))).toBe("not_found");
  });

  it("refuses more than 500 pages, with the count (D3)", async () => {
    const sbu = await createSbuRow();
    const space = await createSpaceRow(sbu.id);
    const owner = await createUser();
    await grant(space.id, { type: "user", id: owner.id }, "space.edit", "space.export");
    const actor = await actorFor(owner);
    const root = await makePage(actor, space.id);
    const [version] = await db().select().from(pageVersions).where(eq(pageVersions.pageId, root.id));
    await db().execute(sql`
      with made as (
        insert into pages (organization_id, space_id, parent_id, position, title, slug, owner_user_id, current_version)
        select ${root.organizationId}, ${space.id}, ${root.id}, n, 'Bulk ' || n, 'bulk-' || n, ${owner.id}, 1
        from generate_series(1, 500) as n
        returning id, title
      )
      insert into page_versions (organization_id, page_id, number, title, content, schema_version, published_by_user_id, contributor_user_ids)
      select ${root.organizationId}, made.id, 1, made.title, ${JSON.stringify(version.content)}::jsonb, ${version.schemaVersion}, ${owner.id}, array[${owner.id}]::uuid[]
      from made
    `);
    const refused = await run(actor, { pageId: root.id, tree: true }).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(ExportTooLargeError);
    expect((refused as ExportTooLargeError).pages).toBe(501);
  });

  it("lets a person run two exports at once, not more", async () => {
    const first = await exportPages(db(), storage, exporter, { pageId: top.id, tree: false, format: "markdown", paper: "A4" });
    const second = await exportPages(db(), storage, exporter, { pageId: top.id, tree: false, format: "markdown", paper: "A4" });
    expect(await code(exportPages(db(), storage, exporter, { pageId: top.id, tree: false, format: "markdown", paper: "A4" }))).toBe("busy");
    await read(first.body);
    await read(second.body);
    expect(await code(run(exporter, { pageId: top.id }))).toBe("allowed");
  });
});

describe("importing", () => {
  let importer: Actor;
  let importSpace: string;
  const services = () => ({ storage, scanner: undefined });
  const zipOf = (entries: Record<string, string | Uint8Array>) =>
    zipSync(Object.fromEntries(Object.entries(entries).map(([path, value]) => [path, typeof value === "string" ? strToU8(value) : value])));
  const input = (uploads: ImportInput["uploads"], extra: Partial<ImportInput> = {}): ImportInput => ({
    spaceId: importSpace,
    parentId: null,
    uploads,
    titles: {},
    publish: true,
    key: key(),
    ...extra,
  });
  const storedCount = async () => (await db().select({ total: count() }).from(storedObjects))[0].total;

  beforeAll(async () => {
    const person = await createUser();
    const sbu = await createSbuRow();
    importSpace = (await createSpaceRow(sbu.id)).id;
    await grant(importSpace, { type: "user", id: person.id }, "space.edit", "space.export");
    importer = await actorFor(person);
  });

  it("previews pages, titles and unused files without storing anything (D15)", async () => {
    const before = await storedCount();
    const tag = randomUUID().slice(0, 8);
    const preview = await previewImport(db(), importer, {
      spaceId: importSpace,
      parentId: null,
      uploads: [{ name: "docs.zip", bytes: zipOf({ [`Guide ${tag}.md`]: "# Guide", [`Guide ${tag}/Step.md`]: "![p](../p.png)", "p.png": PNG, "unused.txt": "x" }) }],
    });
    expect(preview.pages.map(({ title, parentKey }) => [title, parentKey])).toEqual([["Guide", null], ["Step", `Guide ${tag}.md`]]);
    expect(preview.skipped).toEqual(["unused.txt"]);
    expect(preview.files).toBe(1);
    expect(await storedCount()).toBe(before);
  });

  it("imports a ZIP as published pages, with links by ID and files on their pages (D11, D14, D16, D17)", async () => {
    const tag = randomUUID().slice(0, 8);
    const zip = zipOf({
      [`Guide ${tag}.md`]: `---\ntitle: Guide ${tag}\n---\nRead [the step](Guide%20${tag}/Step%20one.md).\n\n- [ ] A task`,
      [`Guide ${tag}/Step one.md`]: `# Step one ${tag}\n\n![The picture](../images/p.png)\n\n[Back](../Guide%20${tag}.md) <b>bold?</b>`,
      "images/p.png": PNG,
    });
    const requestId = randomUUID();
    const result = await importPages(db(), services(), { ...importer, requestId }, input([{ name: "docs.zip", bytes: zip }]));
    const made = await db().select().from(pages).where(and(eq(pages.spaceId, importSpace), inArray(pages.title, [`Guide ${tag}`, `Step one ${tag}`])));
    const guide = made.find((page) => page.title === `Guide ${tag}`)!;
    const step = made.find((page) => page.title === `Step one ${tag}`)!;
    expect(result.pageId).toBe(guide.id);
    expect(step.parentId).toBe(guide.id);
    expect(guide.parentId).toBeNull();
    expect([guide.currentVersion, step.currentVersion]).toEqual([1, 1]);
    const [stepVersion] = await db().select().from(pageVersions).where(eq(pageVersions.pageId, step.id));
    expect(stepVersion.note).toBe(IMPORT_NOTE);
    const json = JSON.stringify(stepVersion.content);
    expect(json).toContain(`"pageId":"${guide.id}"`);
    // HTML is kept as text (D13).
    expect(json).toContain('"text":"<b>"');
    const [file] = await db().select().from(files).where(eq(files.pageId, step.id));
    expect(file.name).toBe("p.png");
    expect(json).toContain(`"fileId":"${file.id}"`);
    // Readers see the picture once it is published.
    const [shown] = await db().select().from(fileVersions).where(eq(fileVersions.fileId, file.id));
    expect(shown.visibleToReaders).toBe(true);
    const page = await getPage(db(), importer, { spaceId: importSpace, slug: step.slug });
    expect("files" in page && Object.values(page.files)[0]).toMatchObject({ state: "ok", name: "p.png", kind: "image/png" });
    // The draft opens in the editor.
    expect((await getDraft(db(), importer, { spaceId: importSpace, slug: guide.slug })).title).toBe(`Guide ${tag}`);
    const audits = await db().select().from(auditEvents).where(eq(auditEvents.requestId, requestId));
    const imported = audits.find(({ event }) => event === "pages.imported")!;
    expect(imported).toMatchObject({ targetType: "space", targetId: importSpace, details: { spaceId: importSpace, pages: 2, files: 1, published: true } });
    expect(audits.filter(({ event }) => event === "pages.created")).toHaveLength(2);
    expect(JSON.stringify(audits)).not.toContain(tag);
  });

  it("imports Markdown files as drafts when asked, under a page", async () => {
    const parent = await makePage(importer, importSpace);
    const tag = randomUUID().slice(0, 8);
    await importPages(db(), services(), importer, input([{ name: `One ${tag}.md`, bytes: strToU8("one") }, { name: `Two ${tag}.md`, bytes: strToU8("two") }], { parentId: parent.id, publish: false }));
    const made = await db().select().from(pages).where(eq(pages.parentId, parent.id));
    expect(made.map(({ title }) => title).sort()).toEqual([`One ${tag}`, `Two ${tag}`]);
    expect(made.every((page) => page.currentVersion === null)).toBe(true);
    const drafts = await db().select().from(pageDrafts).where(inArray(pageDrafts.pageId, made.map(({ id }) => id)));
    expect(drafts.every((row) => row.editorUserIds.includes(importer.userId))).toBe(true);
  });

  it("suggests free titles for clashes, and refuses a clash that is kept (D15)", async () => {
    const taken = `Taken ${randomUUID().slice(0, 8)}`;
    await makePage(importer, importSpace, { title: taken });
    const uploads = [{ name: "a.md", bytes: strToU8(`# ${taken}`) }, { name: "b.md", bytes: strToU8(`# ${taken}`) }];
    const preview = await previewImport(db(), importer, { spaceId: importSpace, parentId: null, uploads });
    expect(preview.pages.map(({ suggested }) => suggested)).toEqual([`${taken} 2`, `${taken} 3`]);
    const before = await db().select({ total: count() }).from(pages).where(eq(pages.spaceId, importSpace));
    await expect(importPages(db(), services(), importer, input(uploads, { titles: { "a.md": `${taken} 2` } }))).rejects.toBeInstanceOf(ImportClashError);
    const after = await db().select({ total: count() }).from(pages).where(eq(pages.spaceId, importSpace));
    expect(after).toEqual(before);
    await importPages(db(), services(), importer, input(uploads, { titles: { "a.md": `${taken} 2`, "b.md": `${taken} 3` } }));
  });

  it("makes nothing and keeps no files when the import fails, even after storing them (D18)", async () => {
    const tag = randomUUID().slice(0, 8);
    const zip = zipOf({ [`Page ${tag}.md`]: "![x](x.png)", "x.png": PNG });
    const preview = await previewImport(db(), importer, { spaceId: importSpace, parentId: null, uploads: [{ name: "z.zip", bytes: zip }] });
    expect(preview.pages[0].suggested).toBeUndefined();
    // Someone takes the title after the preview.
    await makePage(importer, importSpace, { title: `Page ${tag}` });
    const before = await storedCount();
    await expect(importPages(db(), services(), importer, input([{ name: "z.zip", bytes: zip }]))).rejects.toBeInstanceOf(ImportClashError);
    expect(await storedCount()).toBe(before);
  });

  it("returns the first result when sent again with the same key, storing nothing more", async () => {
    const tag = randomUUID().slice(0, 8);
    const zip = zipOf({ [`Again ${tag}.md`]: "![x](x.png)", "x.png": PNG });
    const same = input([{ name: "z.zip", bytes: zip }]);
    const first = await importPages(db(), services(), importer, same);
    const stored = await storedCount();
    const second = await importPages(db(), services(), importer, same);
    expect(second).toEqual(first);
    expect(await storedCount()).toBe(stored);
    const made = await db().select().from(pages).where(and(eq(pages.spaceId, importSpace), eq(pages.title, `Again ${tag}`)));
    expect(made).toHaveLength(1);
    // Different files with the same key are a conflict.
    expect(await code(importPages(db(), services(), importer, { ...same, uploads: [{ name: "y.md", bytes: strToU8("y") }] }))).toBe("conflict");
  });

  it("refuses files it can't read, and ZIPs over the limits (D18, D20)", async () => {
    await expect(importPages(db(), services(), importer, input([{ name: "bad.md", bytes: new Uint8Array([0xc3, 0x28]) }]))).rejects.toBeInstanceOf(ImportInvalidError);
    await expect(previewImport(db(), importer, { spaceId: importSpace, parentId: null, uploads: [{ name: "z.zip", bytes: strToU8("PK\u0003\u0004 broken") }] })).rejects.toBeInstanceOf(ZipRefusedError);
    const many = zipOf(Object.fromEntries(Array.from({ length: 2001 }, (_, index) => [`${index}.txt`, "x"])));
    await expect(previewImport(db(), importer, { spaceId: importSpace, parentId: null, uploads: [{ name: "z.zip", bytes: many }] })).rejects.toBeInstanceOf(ZipRefusedError);
  });

  it("is refused where the person can't create pages, and in archived spaces (D12)", async () => {
    const uploads = [{ name: "a.md", bytes: strToU8("a") }];
    expect(await code(importPages(db(), services(), reader, input(uploads, { spaceId })))).toBe("forbidden");
    expect(await code(importPages(db(), services(), outsider, input(uploads, { spaceId })))).toBe("not_found");
    expect(await code(previewImport(db(), exporter, { spaceId, parentId: top.id, uploads }))).toBe("forbidden");
    expect(await code(previewImport(db(), author, { spaceId: otherSpaceId, parentId: top.id, uploads }))).toBe("not_found");
    const sbu = await createSbuRow();
    const archived = await createSpaceRow(sbu.id, "archived");
    await grant(archived.id, { type: "user", id: importer.userId }, "space.edit");
    expect(await code(previewImport(db(), importer, { spaceId: archived.id, parentId: null, uploads }))).toBe("forbidden");
  });

  it("imports what it exports, keeping the tree and the links (D4)", async () => {
    const exported = await run(author, { pageId: top.id, tree: true });
    const sbu = await createSbuRow();
    const target = (await createSpaceRow(sbu.id)).id;
    await grant(target, { type: "user", id: author.userId }, "space.edit");
    await importPages(db(), services(), author, { ...input([{ name: "export.zip", bytes: exported.bytes }]), spaceId: target });
    const made = await db().select().from(pages).where(and(eq(pages.spaceId, target), isNull(pages.trashedAt)));
    const byTitle = new Map(made.map((page) => [page.title, page]));
    expect([...byTitle.keys()].sort()).toEqual([titles.top, titles.child, titles.hidden, titles.underHidden, titles.underDraft].sort());
    expect(byTitle.get(titles.child)!.parentId).toBe(byTitle.get(titles.top)!.id);
    expect(byTitle.get(titles.underHidden)!.parentId).toBe(byTitle.get(titles.hidden)!.id);
    const [version] = await db().select().from(pageVersions).where(eq(pageVersions.pageId, byTitle.get(titles.child)!.id));
    const json = JSON.stringify(version.content);
    expect(json).toContain(`"pageId":"${byTitle.get(titles.top)!.id}"`);
    expect(json).toContain('"shown":"image"');
  });

  it("reads a large import without holding up other requests (D25)", async () => {
    const line = "A paragraph with *emphasis*, **bold** and a [link](other.md), plus `code`.\n\n";
    const big = strToU8(line.repeat(Math.ceil((800 * 1024) / line.length)));
    const { result: preview, took, longest, busy } = await watchThread(() =>
      previewImport(db(), importer, { spaceId: importSpace, parentId: null, uploads: [{ name: "Big.md", bytes: big }] }),
    );
    expect(preview.pages).toHaveLength(1);
    expect(took).toBeGreaterThan(1_000);
    // Read here, the thread is held for the whole read (3.4 seconds measured).
    expect(longest).toBeLessThan(400);
    expect(busy).toBeLessThan(0.5);
  }, 60_000);

  it("tells watchers through the outbox, after commit", async () => {
    const tag = randomUUID().slice(0, 8);
    const before = (await db().select({ total: count() }).from(outboxEvents))[0].total;
    await importPages(db(), services(), importer, input([{ name: `Watched ${tag}.md`, bytes: strToU8("x") }]));
    const after = (await db().select({ total: count() }).from(outboxEvents))[0].total;
    expect(after).toBeGreaterThan(before);
    const events = await db().select().from(outboxEvents).orderBy(sql`${outboxEvents.createdAt} desc`).limit(5);
    expect(JSON.stringify(events)).not.toContain(tag);
  });
});
