import { createHash, randomBytes, randomUUID } from "node:crypto";

import { and, eq, inArray, sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { getDatabase } from "@/db";
import { auditEvents, files, fileVersions, organizations, outboxEvents, storedObjects, userSessions } from "@/db/schema";
import type { AppError } from "@/infrastructure/errors/app-error";
import { MissingObjectError, type FileStorageService } from "@/infrastructure/files/file-storage";
import { dispatchOutbox } from "@/infrastructure/outbox/dispatch-outbox";
import { withTransaction } from "@/infrastructure/transactions/with-transaction";
import { downloadFile } from "@/modules/files/downloads";
import { createFileHandlers, fileEventDefinitions } from "@/modules/files/file-events";
import { listFileTrash, purgeFile, purgeOldFiles, restoreFile } from "@/modules/files/file-trash";
import { copyFileToPage, getFileViews, listPageFiles, openFile, renameFile, trashFile } from "@/modules/files/files";
import { holdObject } from "@/modules/files/page-files";
import { removeLeftoverUploads } from "@/modules/files/uploads";
import { updateSettings } from "@/modules/organization/settings";
import { parseContent, type PageContent } from "@/modules/pages/content";
import { discardDraft, listDiscardedDrafts } from "@/modules/pages/discarded-drafts";
import { copyPage, getPage } from "@/modules/pages/pages";
import { purgePage, restorePage, trashPage } from "@/modules/pages/trash";
import type { Actor } from "@/modules/permissions/authorize";

import { ownerDb } from "../../helpers/owner-database";
import { actorFor, auditOf, createUser } from "../../helpers/accounts";
import { makeReleasesDue, parts, readAll, testDisk, testS3, upload } from "../../helpers/files";
import { draftRow, key, makePage, pageRow, publish, restrict, write } from "../../helpers/pages";
import { GIF, HTML, PNG, SVG } from "../../helpers/sample-files";
import { createSbuRow, createSpaceRow, grant } from "../../helpers/spaces";

const db = () => getDatabase();
type User = Awaited<ReturnType<typeof createUser>>;
type Page = Awaited<ReturnType<typeof makePage>>;

let storage: FileStorageService;
let adminUser: User;
let admin: Actor; // of the space
let editorUser: User;
let editor: Actor; // may edit and delete
let readerUser: User;
let reader: Actor;
let spaceId: string;
let page: Page;

beforeAll(() => {
  storage = testDisk();
});

beforeEach(async () => {
  adminUser = await createUser();
  editorUser = await createUser();
  readerUser = await createUser();
  [admin, editor, reader] = [await actorFor(adminUser), await actorFor(editorUser), await actorFor(readerUser)];
  spaceId = (await createSpaceRow((await createSbuRow([], [adminUser])).id)).id;
  await grant(spaceId, { type: "user", id: editorUser.id }, "space.edit", "space.delete");
  await grant(spaceId, { type: "user", id: readerUser.id }, "space.view");
  page = await makePage(editor, spaceId);
});

const codeOf = (work: Promise<unknown>) =>
  work.then(
    () => "done",
    (error: AppError) => error.code,
  );
const names = async (actor: Actor, pageId = page.id) =>
  (await listPageFiles(db(), actor, pageId)).files.map(({ name }) => name);
const versionsOf = async (actor: Actor) =>
  (await listPageFiles(db(), actor, page.id)).files[0]?.versions.map(({ view }) => view.number) ?? [];
const fileRow = async (id: string) => (await db().select().from(files).where(eq(files.id, id)))[0];
const objectOf = async (fileId: string, number = 1) =>
  (
    await db()
      .select({ object: storedObjects })
      .from(fileVersions)
      .innerJoin(storedObjects, eq(storedObjects.id, fileVersions.storedObjectId))
      .where(and(eq(fileVersions.fileId, fileId), eq(fileVersions.number, number)))
  )[0]?.object;
const open = (actor: Actor | null, fileId: string, number = 1) =>
  openFile(db(), actor, { fileId, number });
const deliver = (to: FileStorageService = storage) =>
  makeReleasesDue().then(() =>
    dispatchOutbox(db(), fileEventDefinitions, createFileHandlers(to), { events: ["files.object-released"] }),
  );
const stored = (objectKey: string) =>
  storage.read(objectKey).then(
    async (stream) => (await readAll(stream)).toString(),
    (error) => {
      if (error instanceof MissingObjectError) return undefined;
      throw error;
    },
  );
const media = (fileId: string, number = 1, shown = "file") => ({ type: "media", attrs: { fileId, number, shown } });
const doc = (...content: unknown[]): PageContent => parseContent({ type: "doc", content });
const read = async (actor: Actor, slug = page.slug) => {
  const result = await getPage(db(), actor, { spaceId, slug });
  if (result.redirectTo !== undefined) throw new Error("Redirected");
  return result;
};
const trash = async (fileId: string) =>
  trashFile(db(), editor, { fileId, expectedVersion: (await fileRow(fileId)).version });

describe.each(["disk", "s3"])("uploading to %s", (kind) => {
  it("stores, describes, downloads and removes a file", async () => {
    const place = kind === "s3" ? await testS3() : storage;
    const bytes = Buffer.concat([PNG, randomBytes(200_000)]);
    const view = await upload(place, editor, page.id, bytes, { name: "Cat.PNG" });
    expect(view).toMatchObject({ name: "Cat.PNG", number: 1, kind: "image/png", size: bytes.length, width: 1, height: 1, newest: 1 });
    expect(await objectOf(view.fileId)).toMatchObject({
      checksum: createHash("sha256").update(bytes).digest("hex"),
      scan: "none",
      uploadedByUserId: editorUser.id,
    });
    const response = await downloadFile(db(), place, reader, {
      fileId: view.fileId,
      number: "1",
      download: false,
      method: "GET",
      headers: new Headers({ range: "bytes=10-19" }),
    });
    expect(response.status).toBe(206);
    expect(Buffer.from(await response.arrayBuffer()).equals(bytes.subarray(10, 20))).toBe(true);
    const { key: objectKey } = await open(reader, view.fileId);
    await trash(view.fileId);
    await purgeFile(db(), admin, { spaceId, fileId: view.fileId });
    await deliver(place);
    await expect(place.read(objectKey)).rejects.toThrow(MissingObjectError);
  });
});

describe("uploading", () => {
  it("audits IDs only, and names nothing in the outbox", async () => {
    const secret = `secret-${randomUUID()}`;
    const view = await upload(storage, editor, page.id, secret, { name: `${secret}.txt` });
    await upload(storage, editor, page.id, secret, { name: `${secret}.txt` });
    const row = await fileRow(view.fileId);
    await renameFile(db(), editor, { fileId: view.fileId, name: `${secret}.md`, expectedVersion: row.version });
    await trash(view.fileId);
    await restoreFile(db(), admin, { spaceId, fileId: view.fileId });
    await trash(view.fileId);
    await purgeFile(db(), admin, { spaceId, fileId: view.fileId });
    expect(await auditOf(view.fileId)).toEqual([
      "files.added", "files.replaced", "files.renamed", "files.trashed", "files.restored", "files.trashed", "files.purged",
    ]);
    const all = JSON.stringify([
      await db().select().from(auditEvents).where(eq(auditEvents.targetId, view.fileId)),
      await db().select().from(outboxEvents),
    ]);
    expect(all).not.toContain(secret);
    expect(all).not.toContain(createHash("sha256").update(secret).digest("hex"));
  });

  it("makes a new version of a name already there, without regard to case", async () => {
    const first = await upload(storage, editor, page.id, "one", { name: "Notes.txt" });
    const second = await upload(storage, editor, page.id, "two", { name: "NOTES.txt" });
    expect(second).toMatchObject({ fileId: first.fileId, number: 2, newest: 2, name: "Notes.txt" });
    expect(await versionsOf(reader)).toEqual([2, 1]);
    expect(await stored((await open(reader, first.fileId, 1)).key)).toBe("one");
    expect(await stored((await open(reader, first.fileId, 2)).key)).toBe("two");
  });

  it("gives every version its own number when many arrive at once", async () => {
    const views = await Promise.all(
      ["a", "b", "c", "d"].map((value) => upload(storage, editor, page.id, value, { name: "same.txt" })),
    );
    expect(new Set(views.map(({ fileId }) => fileId)).size).toBe(1);
    expect(views.map(({ number }) => number).sort()).toEqual([1, 2, 3, 4]);
  });

  it("gives pasted images names of their own", async () => {
    const options = { name: "image.png", unnamed: true, place: "editor" as const };
    const one = await upload(storage, editor, page.id, PNG, options);
    const two = await upload(storage, editor, page.id, GIF, options);
    expect(one.fileId).not.toBe(two.fileId);
    expect(one.name).toMatch(/^pasted-[0-9a-f]{8}\.png$/);
    expect(two.name).toMatch(/\.gif$/);
  });

  it("decides the kind from the bytes, whatever the name says", async () => {
    const image = await upload(storage, editor, page.id, HTML, { name: "cat.png" });
    expect(image).toMatchObject({ kind: "text/plain", width: null });
    const drawing = await upload(storage, editor, page.id, SVG, { name: "cat.svg" });
    for (const { fileId } of [image, drawing]) {
      const { headers } = await downloadFile(db(), storage, reader, { fileId, number: "1", download: false, method: "GET", headers: new Headers() });
      expect(headers.get("content-type")).toBe("application/octet-stream");
      expect(headers.get("content-disposition")).toMatch(/^attachment/);
      expect(headers.get("x-content-type-options")).toBe("nosniff");
    }
  });

  it("refuses what is too large, whether or not it says so, and keeps none of it", async () => {
    await db().update(organizations).set({ maxFileMegabytes: 1 });
    try {
      const over = randomBytes(1024 * 1024 + 1);
      expect(await codeOf(upload(storage, editor, page.id, over))).toBe("too_large");
      expect(await codeOf(upload(storage, editor, page.id, "a", { declaredSize: over.length }))).toBe("too_large");
      expect(await codeOf(upload(storage, editor, page.id, over.subarray(1)))).toBe("done");
    } finally {
      await db().update(organizations).set({ maxFileMegabytes: 100 });
    }
    expect((await listPageFiles(db(), editor, page.id)).files).toHaveLength(1);
    expect(await unattached()).toBe(0);
  });

  const unattached = async () =>
    (
      await db()
        .select({ id: storedObjects.id })
        .from(storedObjects)
        .where(
          and(
            eq(storedObjects.uploadedByUserId, editorUser.id),
            sql`not exists (select 1 from file_versions v where v.stored_object_id = ${storedObjects.id})`,
          ),
        )
    ).length;

  it("keeps nothing of a broken upload", async () => {
    async function* broken() {
      yield Buffer.from("half");
      throw new Error("Connection lost");
    }
    expect(await codeOf(upload(storage, editor, page.id, "", { body: broken() }))).toBe("validation_failed");
    expect(await unattached()).toBe(0);
    expect(await names(editor)).toEqual([]);
  });

  it("says when storage fails, and keeps nothing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const failing: FileStorageService = {
      ...storage,
      write: () => Promise.reject(new Error("Disk full")),
      read: () => Promise.reject(new Error("Gone")),
      remove: () => Promise.reject(new Error("Gone")),
    };
    expect(await codeOf(upload(failing, editor, page.id, "a"))).toBe("storage_unavailable");
    expect(await unattached()).toBe(0);
    const view = await upload(storage, editor, page.id, "a");
    expect(
      await codeOf(downloadFile(db(), failing, reader, { fileId: view.fileId, number: "1", download: false, method: "GET", headers: new Headers() })),
    ).toBe("storage_unavailable");
    vi.restoreAllMocks();
  });

  it("checks permission again when the file is attached", async () => {
    const result = upload(storage, editor, page.id, "", {
      body: (async function* () {
        yield Buffer.from("a");
        await db().update(userSessions).set({ endedAt: new Date() }).where(eq(userSessions.id, editor.sessionId));
        yield Buffer.from("b");
      })(),
    });
    expect(await codeOf(result)).toBe("unauthenticated");
    expect(await names(admin)).toEqual([]);
    expect(await unattached()).toBe(0);
  });

  it("allows five at once for each person, and frees them afterwards", async () => {
    let finish = () => {};
    const wait = new Promise<void>((resolve) => (finish = resolve));
    let begun = 0;
    const slow = (index: number) =>
      upload(storage, editor, page.id, "", {
        name: `${index}.txt`,
        body: (async function* () {
          begun += 1;
          await wait;
          yield Buffer.from("a");
        })(),
      });
    const running = [0, 1, 2, 3, 4].map(slow);
    await vi.waitFor(() => expect(begun).toBe(5));
    expect(await codeOf(slow(5))).toBe("too_many");
    expect(await codeOf(upload(storage, admin, page.id, "b", { name: "other.txt" }))).toBe("done");
    finish();
    await Promise.all(running);
    expect(await codeOf(upload(storage, editor, page.id, "c", { name: "after.txt" }))).toBe("done");
  });

  it("holds 500 files on a page, though new versions still fit", async () => {
    await db().insert(files).values(
      Array.from({ length: 500 }, (_, index) => ({ organizationId: page.organizationId, pageId: page.id, name: `f${index}`, nameKey: `f${index}` })),
    );
    expect(await codeOf(upload(storage, editor, page.id, "a", { name: "one more" }))).toBe("too_many_files");
    expect(await codeOf(upload(storage, editor, page.id, "a", { name: "f1" }))).toBe("done");
  });

  it("uses little memory for a large file", async () => {
    const block = randomBytes(1024 * 1024);
    let most = 0;
    const before = process.memoryUsage().rss;
    const view = await upload(storage, editor, page.id, "", {
      body: (async function* () {
        for (let count = 0; count < 100; count += 1) {
          most = Math.max(most, process.memoryUsage().rss - before);
          yield block;
        }
      })(),
    });
    expect(view.size).toBe(100 * block.length);
    console.log(`Memory while uploading 100 MB: ${Math.round(most / 1024 / 1024)} MB more`);
    expect(most).toBeLessThan(60 * 1024 * 1024);
  });
});

describe("scanning", () => {
  it("attaches clean files, and marks them", async () => {
    const seen: string[] = [];
    const view = await upload(storage, editor, page.id, "fine", {
      scanner: async (body) => {
        for await (const chunk of body) seen.push(Buffer.from(chunk).toString());
        return true;
      },
    });
    expect(seen.join("")).toBe("fine");
    expect((await objectOf(view.fileId)).scan).toBe("clean");
  });

  it("refuses and audits infected files", async () => {
    expect(await codeOf(upload(storage, editor, page.id, "bad", { scanner: async () => false }))).toBe("infected");
    expect(await names(editor)).toEqual([]);
    expect(await auditOf(page.id)).toContain("files.refused-infected");
  });

  it("refuses everything when the scanner can't be reached", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await codeOf(upload(storage, editor, page.id, "a", { scanner: () => Promise.reject(new Error("Down")) }))).toBe("scanner_unavailable");
    expect(await names(editor)).toEqual([]);
    expect(await auditOf(page.id)).not.toContain("files.refused-infected");
    vi.restoreAllMocks();
  });
});

describe("what readers see", () => {
  const draftUpload = (value: string, name = "draft.txt") =>
    upload(storage, editor, page.id, value, { name, place: "editor" });

  it("files added while editing are hidden until a published version uses them", async () => {
    const used = await draftUpload("used", "used.txt");
    const unused = await draftUpload("unused", "unused.txt");
    for (const { fileId } of [used, unused]) {
      expect(await codeOf(open(reader, fileId))).toBe("not_found");
      expect(await codeOf(open(editor, fileId))).toBe("done");
    }
    expect(await names(reader)).toEqual([]);
    expect(await names(editor)).toEqual(["unused.txt", "used.txt"]);

    await write(editor, page.id, doc(media(used.fileId)));
    expect(await codeOf(open(reader, used.fileId))).toBe("not_found");
    await publish(editor, page.id);
    expect(await names(reader)).toEqual(["used.txt"]);
    expect(await codeOf(open(reader, unused.fileId))).toBe("not_found");
    expect((await read(reader)).files).toMatchObject({ [`${used.fileId}:1`]: { state: "ok", name: "used.txt" } });
  });

  it("a new version added while editing stays hidden, though older ones are seen", async () => {
    const first = await upload(storage, editor, page.id, "old", { name: "plan.txt" });
    await write(editor, page.id, doc(media(first.fileId)));
    await publish(editor, page.id);
    const second = await draftUpload("new", "plan.txt");
    expect(second).toMatchObject({ fileId: first.fileId, number: 2 });
    expect(await versionsOf(reader)).toEqual([1]);
    expect(await versionsOf(editor)).toEqual([2, 1]);
    expect(await codeOf(open(reader, first.fileId, 2))).toBe("not_found");
    expect((await read(reader)).files[`${first.fileId}:1`]).toMatchObject({ newest: 1 });
    expect((await read(editor)).files[`${first.fileId}:1`]).toMatchObject({ newest: 2 });

    // Published pages keep the version they were published with.
    const third = await upload(storage, editor, page.id, "newest", { name: "plan.txt" });
    expect(third.number).toBe(3);
    expect(await versionsOf(reader)).toEqual([3, 1]);
    expect(Object.keys((await read(reader)).files)).toEqual([`${first.fileId}:1`]);

    await write(editor, page.id, doc(media(first.fileId, 2)));
    await publish(editor, page.id);
    expect(await versionsOf(reader)).toEqual([3, 2, 1]);
  });

  it("renaming or deleting a file a person can't see looks like a missing file", async () => {
    const hidden = await draftUpload("a");
    const answers = [
      await codeOf(renameFile(db(), reader, { fileId: hidden.fileId, name: "x", expectedVersion: 1 })),
      await codeOf(renameFile(db(), reader, { fileId: randomUUID(), name: "x", expectedVersion: 1 })),
      await codeOf(trashFile(db(), reader, { fileId: hidden.fileId, expectedVersion: 1 })),
    ];
    expect(answers).toEqual(["not_found", "not_found", "not_found"]);
  });

  it("losing access stops downloads at once, even of what the browser already has", async () => {
    const view = await upload(storage, editor, page.id, PNG, { name: "a.png" });
    const download = (headers = {}) =>
      downloadFile(db(), storage, reader, { fileId: view.fileId, number: "1", download: false, method: "GET", headers: new Headers(headers) });
    const first = await download();
    expect(first.status).toBe(200);
    const etag = first.headers.get("etag")!;
    expect((await download({ "if-none-match": etag })).status).toBe(304);
    await restrict(page, "view", [{ userId: editorUser.id }]);
    expect(await codeOf(download({ "if-none-match": etag }))).toBe("not_found");
    expect(await codeOf(download())).toBe("not_found");
  });

  it("missing, hidden, trashed and purged files give exactly the same error", async () => {
    const [hidden, gone, purged, elsewhere] = [
      await draftUpload("a", "a"),
      await upload(storage, editor, page.id, "b", { name: "b" }),
      await upload(storage, editor, page.id, "c", { name: "c" }),
      await upload(storage, editor, (await (async () => {
        const other = await makePage(editor, spaceId);
        await restrict(other, "view", [{ userId: editorUser.id }]);
        return other;
      })()).id, "d", { name: "d" }),
    ];
    await trash(gone.fileId);
    await trash(purged.fileId);
    await purgeFile(db(), admin, { spaceId, fileId: purged.fileId });
    const errorOf = (fileId: string, number = "1") =>
      downloadFile(db(), storage, reader, { fileId, number, download: false, method: "GET", headers: new Headers() }).then(
        () => undefined,
        ({ name, code, message }: AppError) => ({ name, code, message }),
      );
    const missing = await errorOf(randomUUID());
    expect(missing).toEqual({ name: "AppError", code: "not_found", message: "Not found or no access." });
    for (const { fileId } of [hidden, gone, purged, elsewhere]) expect(await errorOf(fileId)).toEqual(missing);
    expect(await errorOf("not-an-id")).toEqual(missing);
    expect(await errorOf(hidden.fileId, "1; drop")).toEqual(missing);
    expect(await errorOf(hidden.fileId, "99")).toEqual(missing);
  });
});

describe("content", () => {
  it("may use only its own page's files, at versions there are", async () => {
    const other = await makePage(editor, spaceId);
    const foreign = await upload(storage, editor, other.id, "x");
    await write(editor, page.id, doc(media(foreign.fileId)));
    expect(await codeOf(publish(editor, page.id))).toBe("validation_failed");
    const own = await upload(storage, editor, page.id, "x", { place: "editor" });
    await write(editor, page.id, doc(media(own.fileId, 2)));
    expect(await codeOf(publish(editor, page.id))).toBe("validation_failed");
    // Nothing was published, so nothing became visible.
    expect(await codeOf(open(reader, own.fileId))).toBe("not_found");
    expect(await getFileViews(db(), editor, { pageId: page.id, references: [{ fileId: foreign.fileId, number: 1 }] })).toEqual([]);
  });

  it("shows a trashed file as not available, and a purged one as gone, without changing versions", async () => {
    const view = await upload(storage, editor, page.id, "x");
    await write(editor, page.id, doc(media(view.fileId)));
    await publish(editor, page.id);
    const before = (await read(reader)).content;
    await trash(view.fileId);
    expect((await read(reader)).files).toEqual({ [`${view.fileId}:1`]: { state: "trashed", fileId: view.fileId, number: 1 } });
    await purgeFile(db(), admin, { spaceId, fileId: view.fileId });
    const after = await read(reader);
    expect(after.files).toEqual({});
    expect(after.content).toEqual(before);
    // It can still be published.
    await write(editor, page.id, doc(media(view.fileId), { type: "paragraph" }));
    expect(await codeOf(publish(editor, page.id))).toBe("done");
  });

  it("in a discarded draft shows to people who can edit", async () => {
    const view = await upload(storage, editor, page.id, "x", { place: "editor" });
    await write(editor, page.id, doc(media(view.fileId)));
    await discardDraft(db(), editor, { pageId: page.id, confirmedUserIds: (await draftRow(page.id)).editorUserIds });
    const { drafts } = await listDiscardedDrafts(db(), editor, { spaceId, slug: page.slug });
    const { shown } = await listDiscardedDrafts(db(), editor, { spaceId, slug: page.slug, showId: drafts[0].id });
    expect(shown?.files).toMatchObject({ [`${view.fileId}:1`]: { state: "ok" } });
  });
});

describe("copies", () => {
  it("get their own files at the versions used, sharing the bytes until the last is purged", async () => {
    const first = await upload(storage, editor, page.id, "one", { name: "a.txt" });
    await upload(storage, editor, page.id, "two", { name: "a.txt" });
    await upload(storage, editor, page.id, "three", { name: "a.txt" });
    const extra = await upload(storage, editor, page.id, "extra", { name: "extra.txt" });
    await write(editor, page.id, doc(media(first.fileId, 1), media(first.fileId, 3)));
    await publish(editor, page.id);
    const { id } = await copyPage(db(), editor, { pageId: page.id, parentId: null, withChildren: false, key: key() });
    const copy = await pageRow(id);
    const listed = (await listPageFiles(db(), editor, id)).files;
    expect(listed.map(({ name }) => name)).toEqual(["a.txt"]);
    expect(listed[0].id).not.toBe(first.fileId);
    expect(listed[0].versions.map(({ view, draftOnly }) => [view.number, draftOnly])).toEqual([[2, true], [1, true]]);
    const { content } = await draftRow(id);
    expect(content).toEqual(doc(media(listed[0].id, 1), media(listed[0].id, 2)));
    expect(JSON.stringify(content)).not.toContain(first.fileId);
    const shared = await objectOf(first.fileId, 3);
    expect((await objectOf(listed[0].id, 2)).id).toBe(shared.id);
    expect(extra.fileId).toBeTruthy();

    // Permission follows the new page.
    await publish(editor, id);
    await restrict(page, "view", [{ userId: editorUser.id }]);
    expect(await codeOf(open(reader, first.fileId, 3))).toBe("not_found");
    expect(await codeOf(open(reader, listed[0].id, 2))).toBe("done");

    await trash(first.fileId);
    await purgeFile(db(), admin, { spaceId, fileId: first.fileId });
    await deliver();
    expect(await stored(shared.key)).toBe("three");
    await trashPage(db(), editor, { pageId: id, expectedVersion: (await pageRow(id)).version });
    await purgePage(db(), admin, { spaceId, pageId: copy.id });
    // Phase 17 C3: kept for a day, so a backup running now still finds them.
    await dispatchOutbox(db(), fileEventDefinitions, createFileHandlers(storage), { events: ["files.object-released"] });
    expect(await stored(shared.key)).toBe("three");
    const [held] = await db()
      .select({ wait: sql<number>`extract(epoch from ${outboxEvents.availableAt} - clock_timestamp())::int` })
      .from(outboxEvents)
      .where(and(eq(outboxEvents.event, "files.object-released"), eq(outboxEvents.status, "pending")));
    expect(held.wait).toBeGreaterThan(24 * 60 * 60 - 60);
    await deliver();
    expect(await stored(shared.key)).toBeUndefined();
  });

  it("of what can't be copied say it was deleted, and can be published", async () => {
    const gone = await upload(storage, editor, page.id, "x");
    await write(editor, page.id, doc(media(gone.fileId)));
    await publish(editor, page.id);
    await trash(gone.fileId);
    const { id } = await copyPage(db(), editor, { pageId: page.id, parentId: null, withChildren: false, key: key() });
    expect(await names(editor, id)).toEqual([]);
    expect(JSON.stringify((await draftRow(id)).content)).not.toContain(gone.fileId);
    expect(await codeOf(publish(editor, id))).toBe("done");
  });

  it("by someone who can only view hold nothing from the draft", async () => {
    const draftOnly = await upload(storage, editor, page.id, "x", { place: "editor" });
    await write(editor, page.id, doc(media(draftOnly.fileId)));
    const below = await makePage(editor, spaceId);
    await grant(spaceId, { type: "user", id: readerUser.id }, "space.edit");
    await restrict(page, "edit", [{ userId: editorUser.id }]);
    const { id } = await copyPage(db(), reader, { pageId: page.id, parentId: below.id, withChildren: false, key: key() });
    expect(await names(reader, id)).toEqual([]);
  });
});

describe("files pasted from another page", () => {
  it("are copied for someone who can see them, under a name of their own", async () => {
    const target = await makePage(editor, spaceId);
    const source = await upload(storage, editor, page.id, "x", { name: "a.txt" });
    await upload(storage, editor, target.id, "y", { name: "a.txt" });
    const view = await copyFileToPage(db(), editor, { pageId: target.id, fileId: source.fileId, number: 1 });
    expect(view).toMatchObject({ state: "ok", name: "a (2).txt", number: 1 });
    expect((await objectOf(view.fileId)).id).toBe((await objectOf(source.fileId)).id);
    expect(await names(reader, target.id)).toEqual(["a.txt"]);
    expect(await auditOf(view.fileId)).toEqual(["files.copied"]);
    expect(await copyFileToPage(db(), editor, { pageId: page.id, fileId: source.fileId, number: 1 })).toMatchObject({ fileId: source.fileId });
  });

  it("are refused when the person can't see that version, as if missing", async () => {
    const target = await makePage(editor, spaceId);
    await grant(spaceId, { type: "user", id: readerUser.id }, "space.edit");
    await restrict(page, "edit", [{ userId: editorUser.id }]);
    const hidden = await upload(storage, editor, page.id, "x", { place: "editor" });
    const copy = (fileId: string, number = 1) => codeOf(copyFileToPage(db(), reader, { pageId: target.id, fileId, number }));
    expect(await copy(hidden.fileId)).toBe("not_found");
    expect(await copy(randomUUID())).toBe("not_found");
    const seen = await upload(storage, editor, page.id, "x", { name: "seen" });
    expect(await copy(seen.fileId)).toBe("done");
    expect(await copy(seen.fileId, 2)).toBe("not_found");
  });
});

describe("renaming", () => {
  it("refuses names in use and stale forms, and allows a change of case", async () => {
    const a = await upload(storage, editor, page.id, "a", { name: "a.txt" });
    await upload(storage, editor, page.id, "b", { name: "b.txt" });
    const rename = (name: string, expectedVersion: number) =>
      codeOf(renameFile(db(), editor, { fileId: a.fileId, name, expectedVersion }));
    expect(await rename("B.TXT", 1)).toBe("conflict");
    expect(await rename("c.txt", 9)).toBe("conflict");
    expect(await rename("A.txt", 1)).toBe("done");
    expect(await names(reader)).toEqual(["A.txt", "b.txt"]);
    expect(await auditOf(a.fileId)).toEqual(["files.added", "files.renamed"]);
  });
});

describe("trash", () => {
  it("holds files until they are restored, with a new name if needed", async () => {
    const a = await upload(storage, editor, page.id, "a", { name: "a.txt" });
    await trash(a.fileId);
    expect(await names(editor)).toEqual([]);
    expect(await listFileTrash(db(), admin, spaceId)).toMatchObject([{ id: a.fileId, name: "a.txt", pageTitle: page.title }]);
    await upload(storage, editor, page.id, "other", { name: "A.TXT" });
    expect(await codeOf(restoreFile(db(), admin, { spaceId, fileId: a.fileId }))).toBe("conflict");
    await restoreFile(db(), admin, { spaceId, fileId: a.fileId, newName: "a2.txt" });
    expect(await names(reader)).toEqual(["A.TXT", "a2.txt"]);
    expect(await codeOf(restoreFile(db(), admin, { spaceId, fileId: a.fileId }))).toBe("not_found");
    expect(await codeOf(purgeFile(db(), admin, { spaceId, fileId: a.fileId }))).toBe("not_found");
  });

  it("names only files the admin could see", async () => {
    const secret = await upload(storage, editor, page.id, "a", { name: "secret.txt" });
    await trash(secret.fileId);
    await restrict(page, "view", [{ userId: editorUser.id }]);
    expect(await listFileTrash(db(), admin, spaceId)).toMatchObject([{ id: secret.fileId, name: null, pageTitle: null }]);
  });

  it("names a file from the draft only to admins who can edit the page", async () => {
    const draft = await upload(storage, editor, page.id, "a", { name: "draft.txt", place: "editor" });
    await trash(draft.fileId);
    expect((await listFileTrash(db(), admin, spaceId))[0].name).toBe("draft.txt");
    await restrict(page, "edit", [{ userId: editorUser.id }]);
    expect((await listFileTrash(db(), admin, spaceId))[0].name).toBeNull();
  });

  it("can't be reached through another space", async () => {
    const a = await upload(storage, editor, page.id, "a");
    await trash(a.fileId);
    const other = (await createSpaceRow((await createSbuRow([], [adminUser])).id)).id;
    expect(await codeOf(restoreFile(db(), admin, { spaceId: other, fileId: a.fileId }))).toBe("not_found");
    expect(await codeOf(purgeFile(db(), admin, { spaceId: other, fileId: a.fileId }))).toBe("not_found");
    expect(await listFileTrash(db(), admin, other)).toEqual([]);
  });

  it("takes files with their page, and brings them back", async () => {
    const a = await upload(storage, editor, page.id, "a", { name: "a.txt" });
    const b = await upload(storage, editor, page.id, "b", { name: "b.txt" });
    await trash(b.fileId);
    await trashPage(db(), editor, { pageId: page.id, expectedVersion: (await pageRow(page.id)).version });
    expect(await codeOf(open(admin, a.fileId))).toBe("not_found");
    expect(await listFileTrash(db(), admin, spaceId)).toEqual([]);
    expect(await codeOf(restoreFile(db(), admin, { spaceId, fileId: b.fileId }))).toBe("not_found");
    await restorePage(db(), admin, { spaceId, pageId: page.id });
    expect(await names(reader)).toEqual(["a.txt"]);
    expect(await listFileTrash(db(), admin, spaceId)).toHaveLength(1);

    const keys = [(await objectOf(a.fileId)).key, (await objectOf(b.fileId)).key];
    await trashPage(db(), editor, { pageId: page.id, expectedVersion: (await pageRow(page.id)).version });
    await purgePage(db(), admin, { spaceId, pageId: page.id });
    expect(await fileRow(a.fileId)).toBeUndefined();
    await deliver();
    for (const objectKey of keys) expect(await stored(objectKey)).toBeUndefined();
  });

  it("empties after 90 days", async () => {
    const old = await upload(storage, editor, page.id, "old", { name: "old" });
    const recent = await upload(storage, editor, page.id, "recent", { name: "recent" });
    await trash(old.fileId);
    await trash(recent.fileId);
    const age = (id: string, days: number) =>
      db().update(files).set({ trashedAt: sql`now() - make_interval(days => ${days})` }).where(eq(files.id, id));
    await age(old.fileId, 91);
    await age(recent.fileId, 89);
    await purgeOldFiles(db());
    expect(await fileRow(old.fileId)).toBeUndefined();
    expect(await fileRow(recent.fileId)).toBeDefined();
    const [event] = await db().select().from(auditEvents).where(and(eq(auditEvents.targetId, old.fileId), eq(auditEvents.event, "files.purged")));
    expect(event.actorType).toBe("system");
  });
});

describe("stored bytes", () => {
  it("are removed after commit, and tried again when storage fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const a = await upload(storage, editor, page.id, "bytes");
    const { key: objectKey } = await objectOf(a.fileId);
    await trash(a.fileId);
    await purgeFile(db(), admin, { spaceId, fileId: a.fileId });
    expect(await stored(objectKey)).toBe("bytes");
    const failing = { ...storage, remove: () => Promise.reject(new Error("Down")) } as unknown as FileStorageService;
    await deliver(failing);
    expect(await stored(objectKey)).toBe("bytes");
    const mine = sql`${outboxEvents.payload} ->> 'key' = ${objectKey}`;
    expect((await db().select().from(outboxEvents).where(mine))[0]).toMatchObject({ status: "pending", attempts: 1 });
    await db().update(outboxEvents).set({ availableAt: new Date(0) }).where(mine);
    await deliver();
    expect(await stored(objectKey)).toBeUndefined();
    vi.restoreAllMocks();
  });

  it("left by a crash are removed after a day, and nothing in use ever is", async () => {
    const used = await upload(storage, editor, page.id, "used");
    const row = () => db().insert(storedObjects).values({ organizationId: page.organizationId, uploadedByUserId: editorUser.id }).returning();
    const [[old], [recent]] = [await row(), await row()];
    await storage.write(old.key, parts("left"));
    const usedObject = await objectOf(used.fileId);
    await db().update(storedObjects).set({ createdAt: sql`now() - interval '25 hours'` }).where(inArray(storedObjects.id, [old.id, usedObject.id]));
    await removeLeftoverUploads(db());
    await deliver();
    expect(await stored(old.key)).toBeUndefined();
    expect(await stored(usedObject.key)).toBe("used");
    const left = await db().select({ id: storedObjects.id }).from(storedObjects).where(inArray(storedObjects.id, [old.id, recent.id]));
    expect(left).toEqual([{ id: recent.id }]);
  });

  it("stay when a copy and a purge happen at the same time", async () => {
    const target = await makePage(editor, spaceId);
    const a = await upload(storage, editor, page.id, "shared");
    const object = await objectOf(a.fileId);
    await trash(a.fileId);
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    let taken = () => {};
    const begun = new Promise<void>((resolve) => (taken = resolve));
    const copying = withTransaction(db(), async (tx) => {
      expect(await holdObject(tx, object.id)).toBe(true);
      taken();
      await held;
      const [file] = await tx.insert(files).values({ organizationId: page.organizationId, pageId: target.id, name: "c", nameKey: "c" }).returning();
      await tx.insert(fileVersions).values({ organizationId: page.organizationId, fileId: file.id, number: 1, storedObjectId: object.id, visibleToReaders: true, uploadedByUserId: editorUser.id });
    });
    await begun;
    const purging = purgeFile(db(), admin, { spaceId, fileId: a.fileId });
    await new Promise((resolve) => setTimeout(resolve, 200));
    release();
    await Promise.all([copying, purging]);
    await deliver();
    expect(await stored(object.key)).toBe("shared");
  });
});

describe("the database", () => {
  it("refuses changes to file versions, apart from becoming visible", async () => {
    const a = await upload(storage, editor, page.id, "a", { place: "editor" });
    const mine = eq(fileVersions.fileId, a.fileId);
    const refused = async (work: Promise<unknown>) => expect(work).rejects.toThrow();
    await refused(db().update(fileVersions).set({ number: 2 }).where(mine));
    await refused(db().update(fileVersions).set({ number: 2, visibleToReaders: true }).where(mine));
    await refused(db().delete(fileVersions).where(mine));
    await refused(db().execute(sql`truncate file_versions`));
    await db().update(fileVersions).set({ visibleToReaders: true }).where(mine);
    await refused(db().update(fileVersions).set({ visibleToReaders: false }).where(mine));
  });

  it("rolls everything back when a step fails", async () => {
    const before = await upload(storage, editor, page.id, "a", { name: "a" });
    // Makes the transaction that attaches the file fail.
    await ownerDb().execute(sql`alter table stored_objects add constraint test_refuse check (size <> 7) not valid`);
    try {
      await expect(upload(storage, editor, page.id, "1234567", { name: "a" })).rejects.toThrow();
    } finally {
      await ownerDb().execute(sql`alter table stored_objects drop constraint test_refuse`);
    }
    expect((await fileRow(before.fileId)).newestVersion).toBe(1);
    expect(await auditOf(before.fileId)).toEqual(["files.added"]);
  });
});

it("the size limit is changed by organization admins, and audited", async () => {
  const boss = await actorFor(await createUser({ admin: true }));
  const [organization] = await db().select().from(organizations);
  const { name, requireTwoStep, version } = organization;
  await updateSettings(db(), boss, { name, requireTwoStep, maxFileMegabytes: 250, trashDays: 90, expectedVersion: version });
  expect((await listPageFiles(db(), reader, page.id)).maxFileMegabytes).toBe(250);
  expect(await auditOf(organization.id)).toContain("organization.file-limit-changed");
  await db().update(organizations).set({ maxFileMegabytes: 100 });
  await expect(db().update(organizations).set({ maxFileMegabytes: 501 })).rejects.toThrow();
});
