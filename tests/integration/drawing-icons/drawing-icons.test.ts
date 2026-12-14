import { randomUUID } from "node:crypto";

import { zipSync } from "fflate";
import { and, eq, sql } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";

import { getDatabase } from "@/db";
import { auditEvents, drawingIconPacks, drawingIcons, pageVersions, searchEntries } from "@/db/schema";
import type { FileStorageService } from "@/infrastructure/files/file-storage";
import {
  deleteIconPack,
  findDrawingIcons,
  getDrawingIcons,
  listIconPacks,
  listPalettePacks,
  renameIconPack,
  setIconPackRetired,
  uploadIconPack,
} from "@/modules/drawing-icons/drawing-icons";
import { IconPackRefusedError } from "@/modules/drawing-icons/icon-pack-read";
import { exportPages } from "@/modules/import-export/exports";
import { parseContent, type Canvas, type PageContent } from "@/modules/pages/content";
import { getPage } from "@/modules/pages/pages";
import type { Actor } from "@/modules/permissions/authorize";
import { compareVersions, getVersion } from "@/modules/versions/versions";

import { actorFor, createUser } from "../../helpers/accounts";
import { testDisk } from "../../helpers/files";
import { pdfText } from "../../helpers/pdf-text";
import { makePage, pageRow, publish, write } from "../../helpers/pages";
import { createSbuRow, createSpaceRow, grant } from "../../helpers/spaces";

// Uploaded icon packs and cloud service shapes in drawings (3.12, Phase 22).

const db = () => getDatabase();
const encode = (text: string) => new TextEncoder().encode(text);
const svg = (fill: string, extra = "") =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="${fill}"/>${extra}</svg>`;

let storage: FileStorageService;
let admin: Actor;
let editor: Actor;
let reader: Actor;
let spaceId: string;

const tag = () => randomUUID().slice(0, 8);

async function upload(name = `Pack ${tag()}`, files: Record<string, string> = {}) {
  const zip = zipSync(
    Object.fromEntries(
      Object.entries({
        "Compute/Batch_Runner.svg": svg("#ff9900"),
        "Storage/Cold_Archive.svg": svg("#3f8624", '<circle cx="32" cy="32" r="8" fill="#fff"/>'),
        ...files,
      }).map(([path, text]) => [path, encode(text)]),
    ),
  );
  const result = await uploadIconPack(db(), admin, { name, sourceNote: "Drawn for the tests, free to use.", uploads: [{ name: "pack.zip", bytes: zip }] });
  return { ...result, name };
}

const iconsOf = (packId: string) => db().select().from(drawingIcons).where(eq(drawingIcons.packId, packId));

async function eventsFor(packId: string) {
  const rows = await db()
    .select({ event: auditEvents.event, details: auditEvents.details })
    .from(auditEvents)
    .where(sql`${auditEvents.details}->>'packId' = ${packId}`)
    .orderBy(auditEvents.occurredAt);
  return rows;
}

const doc = (...content: unknown[]): PageContent => parseContent({ type: "doc", content });
const drawing = (...content: unknown[]) => ({ type: "canvas", attrs: { id: "c1", layout: "free", description: "Data flow" }, content });
const shape = (id: string, text: string, extra: Record<string, unknown>) => ({
  type: "canvasShape",
  attrs: { id, kind: "icon", x: 0, y: 0, width: 104, height: 112, text, ...extra },
});

async function pageWith(content: PageContent) {
  const page = await makePage(editor, spaceId, { title: `Icons ${randomUUID()}` });
  await write(editor, page.id, content);
  await publish(editor, page.id);
  return pageRow(page.id);
}

async function read(actor: Actor, page: { slug: string }) {
  const result = await getPage(db(), actor, { spaceId, slug: page.slug });
  if (result.redirectTo !== undefined) throw new Error("Redirected");
  return result;
}

async function exported(actor: Actor, pageId: string, format: "markdown" | "pdf") {
  const result = await exportPages(db(), storage, actor, { pageId, tree: false, format, paper: "A4" });
  const parts: Uint8Array[] = [];
  for await (const part of result.body) parts.push(part);
  return new Uint8Array(Buffer.concat(parts));
}

beforeAll(async () => {
  storage = testDisk();
  const adminUser = await createUser({ admin: true, name: "Ada Admin" });
  const editorUser = await createUser({ name: "Eli Editor" });
  const readerUser = await createUser({ name: "Rue Reader" });
  spaceId = (await createSpaceRow((await createSbuRow([], [editorUser])).id)).id;
  await grant(spaceId, { type: "user", id: editorUser.id }, "space.edit", "space.export");
  await grant(spaceId, { type: "user", id: readerUser.id }, "space.view", "space.export");
  [admin, editor, reader] = await Promise.all([adminUser, editorUser, readerUser].map(actorFor));
});

describe("an icon pack", () => {
  it("is uploaded as checked trees, named from its files and folders, and audited without names", async () => {
    const { packId, icons, skipped, name } = await upload(undefined, {
      "Storage/Bad.svg": `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><script>alert(1)</script><rect width="1" height="1"/></svg>`,
      "readme.txt": "not an icon",
    });
    expect(icons).toBe(3);
    expect(skipped).toEqual([]);
    const rows = await iconsOf(packId);
    expect(rows.map(({ name: icon, category }) => `${category}: ${icon}`).sort()).toEqual([
      "Compute: Batch Runner",
      "Storage: Bad",
      "Storage: Cold Archive",
    ]);
    // The script is dropped and its shape kept; what is stored holds no markup.
    expect(JSON.stringify(rows)).not.toMatch(/script|alert|<svg/);

    const listed = (await listIconPacks(db(), admin)).find((pack) => pack.id === packId);
    expect(listed).toMatchObject({ name, icons: 3, retired: false, createdBy: "Ada Admin", sourceNote: "Drawn for the tests, free to use." });
    const events = await eventsFor(packId);
    expect(events).toEqual([{ event: "organization.icon-pack-added", details: { packId, icons: 3 } }]);
    expect(JSON.stringify(events)).not.toContain(name);
  });

  it("reports files it skipped, and refuses a pack with no usable icon", async () => {
    const { skipped } = await upload(undefined, {
      "Compute/batch_runner.svg": svg("#000"),
      "Storage/Doctype.svg": `<!DOCTYPE svg [<!ENTITY x "y">]><svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>`,
    });
    expect(skipped.map(({ reason }) => reason).sort()).toEqual(["duplicate", "unsafe"]);
    await expect(
      uploadIconPack(db(), admin, { name: `Empty ${tag()}`, sourceNote: "x", uploads: [{ name: "empty.svg", bytes: encode("<svg/>") }] }),
    ).rejects.toBeInstanceOf(IconPackRefusedError);
  });

  it("refuses a name in use, whatever its case, and a name with control characters", async () => {
    const { name } = await upload();
    await expect(upload(name.toUpperCase())).rejects.toMatchObject({ code: "conflict" });
    await expect(upload(`Bad\u0007name ${tag()}`)).rejects.toThrow();
  });

  it("is renamed, retired, restored and deleted, each audited", async () => {
    const { packId } = await upload();
    const newName = `Renamed ${tag()}`;
    await renameIconPack(db(), admin, { packId, name: newName });
    await setIconPackRetired(db(), admin, { packId, retired: true });
    // Already retired, so nothing changes and nothing is audited.
    await setIconPackRetired(db(), admin, { packId, retired: true });
    expect((await listPalettePacks(db(), editor)).some((pack) => pack.id === packId)).toBe(false);
    expect((await findDrawingIcons(db(), editor, { packId, query: "", offset: 0 })).icons).toEqual([]);
    await setIconPackRetired(db(), admin, { packId, retired: false });
    expect((await listPalettePacks(db(), editor)).find((pack) => pack.id === packId)).toMatchObject({ name: newName, icons: 2 });
    await deleteIconPack(db(), admin, packId);
    expect(await iconsOf(packId)).toEqual([]);
    expect((await eventsFor(packId)).map(({ event }) => event)).toEqual([
      "organization.icon-pack-added",
      "organization.icon-pack-renamed",
      "organization.icon-pack-retired",
      "organization.icon-pack-restored",
      "organization.icon-pack-deleted",
    ]);
    await expect(deleteIconPack(db(), admin, packId)).rejects.toMatchObject({ code: "not_found" });
  });

  it("is found by words in its icons' names and folders, a page at a time", async () => {
    const { packId, name } = await upload(undefined, {
      ...Object.fromEntries(Array.from({ length: 70 }, (_, index) => [`Many/Widget_${index}.svg`, svg("#123456")])),
      "Odd/100%_done.svg": svg("#654321"),
    });
    const first = await findDrawingIcons(db(), editor, { packId, query: "widget", offset: 0 });
    expect(first.icons).toHaveLength(60);
    expect(first.more).toBe(true);
    expect(first.icons[0]).toMatchObject({ packId, packName: name, category: "Many" });
    const rest = await findDrawingIcons(db(), editor, { packId, query: "widget", offset: 60 });
    expect(rest).toMatchObject({ more: false });
    expect(rest.icons).toHaveLength(10);
    // Words match name or folder, all of them.
    expect((await findDrawingIcons(db(), editor, { packId, query: "cold storage", offset: 0 })).icons.map((icon) => icon.name)).toEqual(["Cold Archive"]);
    // Wildcards are taken as plain characters.
    expect((await findDrawingIcons(db(), editor, { packId, query: "100%", offset: 0 })).icons.map((icon) => icon.name)).toEqual(["100% done"]);
    expect((await findDrawingIcons(db(), editor, { packId, query: "%", offset: 0 })).icons).toHaveLength(1);
    await deleteIconPack(db(), admin, packId);
  });
});

describe("a drawing using icons", () => {
  it("shows a service shape and an uploaded icon to readers, in history, comparison, search and exports", async () => {
    const { packId } = await upload();
    const [batch] = (await iconsOf(packId)).filter((icon) => icon.name === "Batch Runner");
    const content = doc(
      drawing(
        shape("a", "Nightly zqxload", { service: "snowflake.snowpipe" }),
        shape("b", "Batch Runner", { iconId: batch.id }),
        { type: "canvasLine", attrs: { id: "l1", from: "a", to: "b" } },
      ),
    );
    const page = await pageWith(content);

    const shown = await read(reader, page);
    expect(Object.keys(shown.icons)).toEqual([batch.id]);
    expect(shown.icons[batch.id]).toMatchObject({ id: batch.id, name: "Batch Runner" });
    expect(JSON.stringify(shown.content)).toContain("snowflake.snowpipe");

    const version = await getVersion(db(), reader, { spaceId, slug: page.slug, number: 2 });
    expect(Object.keys(version.references.icons)).toEqual([batch.id]);
    const compared = await compareVersions(db(), reader, { spaceId, slug: page.slug, numbers: [1, 2] });
    expect(Object.keys(compared.references.icons)).toEqual([batch.id]);

    const [entry] = await db()
      .select({ body: searchEntries.body })
      .from(searchEntries)
      .where(and(eq(searchEntries.pageId, page.id), eq(searchEntries.kind, "page")));
    expect(entry.body).toContain("Snowpipe (Snowflake)");

    const markdown = Buffer.from(await exported(reader, page.id, "markdown")).toString("utf8");
    expect(markdown).toContain("Nightly zqxload, Snowpipe (Snowflake)");
    const text = (await pdfText(await exported(reader, page.id, "pdf"))).join("\n").replace(/\s+/g, " ");
    expect(text).toContain("Nightly zqxload");
    expect(text).toContain("Snowflake");
    await deleteIconPack(db(), admin, packId);
  });

  it("keeps a retired pack's icons, and shows a placeholder once the pack is deleted, with versions unchanged", async () => {
    const { packId } = await upload();
    const [icon] = await iconsOf(packId);
    const page = await pageWith(doc(drawing(shape("a", "Uses an icon", { iconId: icon.id }))));
    await setIconPackRetired(db(), admin, { packId, retired: true });
    expect(Object.keys((await read(reader, page)).icons)).toEqual([icon.id]);

    const before = await db().select().from(pageVersions).where(eq(pageVersions.pageId, page.id));
    await deleteIconPack(db(), admin, packId);
    const after = await read(reader, page);
    expect(after.icons).toEqual({});
    // The shape keeps its icon ID, and the page still publishes and exports.
    const drawn = after.content?.content.find((block): block is Canvas => block.type === "canvas");
    expect(drawn?.content?.[0].attrs).toMatchObject({ iconId: icon.id });
    expect(await db().select().from(pageVersions).where(eq(pageVersions.pageId, page.id))).toEqual(before);
    await write(editor, page.id, doc(drawing(shape("a", "Still here", { iconId: icon.id }))));
    await publish(editor, page.id);
    const text = (await pdfText(await exported(reader, page.id, "pdf"))).join("\n");
    expect(text).toContain("Still here");
  });

  it("refuses an unknown service, a non-UUID icon and more than one icon", () => {
    for (const extra of [
      { service: "aws.not-a-service" },
      { service: "<script>" },
      { iconId: "../../etc/passwd" },
      { service: "aws.lambda", iconId: randomUUID() },
      { service: "aws.lambda", icon: "database" },
    ]) {
      expect(() => doc(drawing(shape("a", "x", extra)))).toThrow();
    }
  });

  it("gives the editor icons by ID, leaving out missing ones and a damaged stored tree", async () => {
    const { packId } = await upload();
    const [first, second] = await iconsOf(packId);
    // Changed behind the application's back, so it is no longer a tree it would store.
    await db()
      .update(drawingIcons)
      .set({ tree: { viewBox: [0, 0, 1, 1], nodes: [{ name: "script", attrs: {} }] } })
      .where(eq(drawingIcons.id, second.id));
    const given = await getDrawingIcons(db(), editor, [first.id, second.id, randomUUID()]);
    expect(given.map(({ id }) => id)).toEqual([first.id]);
    await db().delete(drawingIconPacks).where(eq(drawingIconPacks.id, packId));
  });
});
