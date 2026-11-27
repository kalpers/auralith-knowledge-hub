import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";

import { getDatabase } from "@/db";
import { auditEvents, comments, favorites, organizations, pageLabels, recentItems, searchEntries, spaces } from "@/db/schema";
import { withTransaction } from "@/infrastructure/transactions/with-transaction";
import { addPageComment, deleteComment, editComment, startInlineThread } from "@/modules/comments/comments";
import { renameFile, trashFile } from "@/modules/files/files";
import { copyPage } from "@/modules/pages/pages";
import { purgePage, restorePage, trashPage } from "@/modules/pages/trash";
import type { Actor } from "@/modules/permissions/authorize";
import { reindexAll, refreshPageEntry } from "@/modules/search/entries";
import { addLabels, getPageLabels, listLabelPages, removeLabel, suggestLabels } from "@/modules/search/labels";
import { setSearchLanguage } from "@/modules/search/language";
import {
  isFavorite,
  listFavorites,
  listRecent,
  MAX_RECENT,
  recordVisit,
  setFavorite,
} from "@/modules/search/personal-lists";
import { findAuthors, getSearchOptions, quickFind, search } from "@/modules/search/search";
import { changeMyName } from "@/modules/auth/account";
import { removeVersions } from "@/modules/versions/removal";
import { restoreVersion as restore } from "@/modules/versions/restore";

const restoreVersion = (actor: Actor, pageId: string, number: number) =>
  restore(getDatabase(), actor, { pageId, number, note: null, confirmedUserIds: [], key: key() });

import { actorFor, createUser } from "../../helpers/accounts";
import { testDisk, upload } from "../../helpers/files";
import { edit, key, makePage, pageRow, publish, restrict, write } from "../../helpers/pages";
import { createSbuRow, createSpaceRow, grant } from "../../helpers/spaces";

const db = () => getDatabase();
/** Letters only, so every language setting keeps it whole. */
const word = () =>
  Array.from({ length: 12 }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))).join("");
const body = (text: string) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });

let editor: Actor;
let reader: Actor;
let outsider: Actor;
let readerId: string;
let editorId: string;
let spaceId: string;
let sbuId: string;

const find = async (actor: Actor, query: string, options: Partial<Parameters<typeof search>[2]> = {}) =>
  (await search(db(), actor, { query, ...options })).results;

beforeAll(async () => {
  const editorUser = await createUser({ name: "Editor Person" });
  const readerUser = await createUser({ name: "Reader Person" });
  const outsiderUser = await createUser();
  editorId = editorUser.id;
  readerId = readerUser.id;
  const sbu = await createSbuRow();
  sbuId = sbu.id;
  spaceId = (await createSpaceRow(sbu.id)).id;
  await grant(spaceId, { type: "user", id: editorUser.id }, "space.edit", "space.comment", "space.delete", "space.administer");
  await grant(spaceId, { type: "user", id: readerUser.id }, "space.view", "space.comment");
  editor = await actorFor(editorUser);
  reader = await actorFor(readerUser);
  outsider = await actorFor(outsiderUser);
});

describe("pages", () => {
  it("finds published text only, never the draft (D4)", async () => {
    const [published, drafted] = [word(), word()];
    const page = await makePage(editor, spaceId, { published: false });
    await edit(editor, page.id, `Plans for ${published}`);
    await publish(editor, page.id);
    await edit(editor, page.id, `Plans for ${drafted}`);

    const results = await find(reader, published);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ kind: "page", pageId: page.id, spaceId, archived: false });
    expect(results[0].excerpt).toContainEqual({ text: published, match: true });
    expect(await find(reader, drafted)).toEqual([]);
    expect(await find(editor, drafted)).toEqual([]);
  });

  it("a never-published page isn't found, even by editors (C2)", async () => {
    const [title, said] = [word(), word()];
    const unpublished = await makePage(editor, spaceId, { title, published: false });
    expect(await find(editor, title)).toEqual([]);
    // Its comments have rows, but aren't found either.
    await addPageComment(db(), editor, { pageId: unpublished.id, body: body(said), key: key() });
    expect(await db().select().from(searchEntries).where(eq(searchEntries.pageId, unpublished.id))).toHaveLength(1);
    expect(await find(editor, said)).toEqual([]);
    // Quick find shows it to editors, as the tree does.
    expect((await quickFind(db(), editor, title)).pages.map(({ title: t }) => t)).toEqual([title]);
    expect((await quickFind(db(), reader, title)).pages).toEqual([]);
  });

  it("ranks title matches first (D6), and English matches forms of a word (8.6)", async () => {
    const stem = word();
    const inText = await makePage(editor, spaceId);
    await edit(editor, inText.id, `${stem} ${stem} ${stem} plans`);
    await publish(editor, inText.id);
    const inTitle = await makePage(editor, spaceId, { title: `About ${stem}` });
    const results = await find(reader, `${stem} plan`);
    expect(results.map(({ pageId }) => pageId)).toEqual([inText.id]);
    expect((await find(reader, stem)).map(({ pageId }) => pageId)).toEqual([inTitle.id, inText.id]);
  });

  it("accepts any typed query, and a blank one lists nothing (D5)", async () => {
    for (const query of ["", "   ", "'", "\"unclosed", "a & | ! :* (", "-", "or", "😀", "x".repeat(5000)]) {
      await expect(search(db(), reader, { query })).resolves.toBeDefined();
      await expect(quickFind(db(), reader, query)).resolves.toBeDefined();
    }
    expect(await find(reader, "")).toEqual([]);
  });

  it("hides pages behind a restriction on an ancestor, and trashed ones", async () => {
    const term = word();
    const parent = await makePage(editor, spaceId);
    const child = await makePage(editor, spaceId, { parentId: parent.id, title: `Child ${term}` });
    expect(await find(reader, term)).toHaveLength(1);
    await restrict(parent, "view", [{ userId: editorId }]);
    expect(await find(reader, term)).toEqual([]);
    expect((await quickFind(db(), reader, term)).pages).toEqual([]);
    expect(await find(editor, term)).toHaveLength(1);

    const row = await pageRow(child.id);
    await trashPage(db(), editor, { pageId: child.id, expectedVersion: row.version });
    expect(await find(editor, term)).toEqual([]);
    await restorePage(db(), editor, { spaceId, pageId: child.id });
    expect(await find(editor, term)).toHaveLength(1);
  });

  it("restoring a version and removing one keep the row current", async () => {
    const [first, second] = [word(), word()];
    const page = await makePage(editor, spaceId, { published: false });
    await edit(editor, page.id, first);
    await publish(editor, page.id);
    await edit(editor, page.id, second);
    await publish(editor, page.id);
    expect(await find(reader, first)).toEqual([]);
    await restoreVersion(editor, page.id, 1);
    expect(await find(reader, first)).toHaveLength(1);
    expect(await find(reader, second)).toEqual([]);

    // Removing version 1 forgets the person who contributed only to it.
    const helper = await createUser();
    await grant(spaceId, { type: "user", id: helper.id }, "space.edit");
    const helperActor = await actorFor(helper);
    const contributed = await makePage(editor, spaceId, { published: false });
    await edit(helperActor, contributed.id, `${first} again`);
    await publish(helperActor, contributed.id);
    await edit(editor, contributed.id, `${first} once more`);
    await publish(editor, contributed.id);
    expect(await find(editor, first, { authorId: helper.id })).toHaveLength(1);
    await removeVersions(db(), editor, { pageId: contributed.id, numbers: [1], reason: "other", note: null, deleteDiscarded: false, fileVersionIds: [] });
    expect(await find(editor, first, { authorId: helper.id })).toEqual([]);
  });

  it("finds a mentioned person by name, and the new name after a change", async () => {
    const person = await createUser({ name: `Mentioned ${word()}` });
    const page = await makePage(editor, spaceId, { published: false });
    await write(editor, page.id, {
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: "Ask " }, { type: "mention", attrs: { userId: person.id } }] }],
    });
    await publish(editor, page.id);
    const first = person.name.split(" ")[1];
    expect(await find(reader, first)).toHaveLength(1);
    const renamed = word();
    await changeMyName(db(), await actorFor(person), `Renamed ${renamed}`);
    expect(await find(reader, first)).toEqual([]);
    expect(await find(reader, renamed)).toHaveLength(1);
  });

  it("rolls the row back with a failed transaction", async () => {
    const [kept, lost] = [word(), word()];
    const page = await makePage(editor, spaceId, { published: false });
    await edit(editor, page.id, kept);
    await publish(editor, page.id);
    await addLabels(db(), editor, { pageId: page.id, names: [lost] }).then(async () => {
      // Removing the label inside a transaction that fails leaves the row as it was.
      await expect(
        withTransaction(db(), async (tx) => {
          await tx.delete(pageLabels).where(eq(pageLabels.pageId, page.id));
          await refreshPageEntry(tx, page.id);
          throw new Error("after the row");
        }),
      ).rejects.toThrow("after the row");
    });
    expect(await find(reader, lost)).toHaveLength(1);
    expect(await find(reader, kept)).toHaveLength(1);
  });
});

describe("comments", () => {
  it("finds comments readers may see, but not threads on the draft (6.7)", async () => {
    const [onPage, onDraft] = [word(), word()];
    const page = await makePage(editor, spaceId);
    const { commentId } = await addPageComment(db(), reader, { pageId: page.id, body: body(`Question ${onPage}`), key: key() });
    await startInlineThread(db(), editor, { pageId: page.id, body: body(`Draft ${onDraft}`), key: key(), on: { type: "draft", quote: "words" } });

    const results = await find(reader, onPage);
    expect(results).toMatchObject([{ kind: "comment", pageId: page.id }]);
    expect(results[0].path).toContain(`#comment-${commentId}`);
    expect(await find(reader, onDraft)).toEqual([]);
    expect(await find(editor, onDraft)).toHaveLength(1);
    expect(await find(reader, onPage, { kinds: ["page"] })).toEqual([]);
  });

  it("follows edits and deletions", async () => {
    const [before, after] = [word(), word()];
    const page = await makePage(editor, spaceId);
    const { commentId } = await addPageComment(db(), reader, { pageId: page.id, body: body(before), key: key() });
    await editComment(db(), reader, { commentId, body: body(after), expectedVersion: 1 });
    expect(await find(reader, before)).toEqual([]);
    expect(await find(reader, after)).toHaveLength(1);
    await deleteComment(db(), reader, { commentId, expectedVersion: 2 });
    expect(await find(reader, after)).toEqual([]);
    expect(await db().select().from(searchEntries).where(eq(searchEntries.commentId, commentId))).toEqual([]);

    // A deleted comment isn't found even if its row were left behind.
    const left = word();
    const { commentId: other } = await addPageComment(db(), reader, { pageId: page.id, body: body(left), key: key() });
    await db()
      .update(comments)
      .set({ body: null, deletedAt: new Date(), deletedByUserId: readerId })
      .where(eq(comments.id, other));
    expect(await db().select().from(searchEntries).where(eq(searchEntries.commentId, other))).toHaveLength(1);
    expect(await find(reader, left)).toEqual([]);
  });
});

describe("files", () => {
  it("finds filenames, but not files only the draft uses, nor trashed ones", async () => {
    const storage = testDisk();
    const [listed, drafted] = [word(), word()];
    const page = await makePage(editor, spaceId);
    const shown = await upload(storage, editor, page.id, "one", { name: `${listed}-report.txt` });
    await upload(storage, editor, page.id, "two", { name: `${drafted}.txt`, place: "editor" });

    expect(await find(reader, listed)).toMatchObject([{ kind: "file", fileName: `${listed}-report.txt` }]);
    expect(await find(reader, drafted)).toEqual([]);
    expect(await find(editor, drafted)).toHaveLength(1);

    const renamed = word();
    await renameFile(db(), editor, { fileId: shown.fileId, name: `${renamed}.txt`, expectedVersion: 1 });
    expect(await find(reader, listed)).toEqual([]);
    expect(await find(reader, renamed)).toHaveLength(1);
    await trashFile(db(), editor, { fileId: shown.fileId, expectedVersion: 2 });
    expect(await find(reader, renamed)).toEqual([]);
  });
});

describe("filters", () => {
  it("filters by SBU, space, label, date and type, and leaves out archived spaces (D7, D8)", async () => {
    const term = word();
    const label = word();
    const otherSbu = await createSbuRow();
    const otherSpace = (await createSpaceRow(otherSbu.id)).id;
    await grant(otherSpace, { type: "user", id: editorId }, "space.edit");
    const here = await makePage(editor, spaceId, { title: `${term} here` });
    const there = await makePage(editor, otherSpace, { title: `${term} there` });
    await addLabels(db(), editor, { pageId: here.id, names: [label, "second"] });

    const ids = async (options: Partial<Parameters<typeof search>[2]>) =>
      (await find(editor, term, options)).map(({ pageId }) => pageId).sort();
    expect(await ids({})).toEqual([here.id, there.id].sort());
    expect(await ids({ sbuId })).toEqual([here.id]);
    expect(await ids({ spaceId: otherSpace })).toEqual([there.id]);
    expect(await ids({ labels: [label] })).toEqual([here.id]);
    expect(await ids({ labels: [label, "missing-label"] })).toEqual([]);
    expect(await ids({ since: new Date(Date.now() + 60_000) })).toEqual([]);
    expect(await ids({ until: new Date(Date.now() - 60 * 60_000) })).toEqual([]);
    expect(await ids({ kinds: ["file"] })).toEqual([]);
    expect(await ids({ authorId: editorId })).toEqual([here.id, there.id].sort());
    expect(await ids({ authorId: readerId })).toEqual([]);

    await db().update(spaces).set({ status: "archived" }).where(eq(spaces.id, otherSpace));
    expect(await ids({})).toEqual([here.id]);
    expect(await ids({ includeArchived: true })).toEqual([here.id, there.id].sort());
    expect((await find(editor, term, { includeArchived: true })).find(({ pageId }) => pageId === there.id)?.archived).toBe(true);

    const options = await getSearchOptions(db(), reader);
    expect(options.spaces.map(({ id }) => id)).toContain(spaceId);
    expect(options.spaces.map(({ id }) => id)).not.toContain(otherSpace);
    expect(options.sbus.map(({ id }) => id)).not.toContain(otherSbu.id);
  });

  it("offers as authors only people whose visible work the person can see", async () => {
    const hidden = await createUser({ name: `Hidden ${word()}` });
    const secret = (await createSpaceRow(sbuId)).id;
    await grant(secret, { type: "user", id: hidden.id }, "space.edit");
    await makePage(await actorFor(hidden), secret);
    expect(await findAuthors(db(), reader, hidden.name)).toEqual([]);
    expect(await findAuthors(db(), reader, "Editor Person")).toContainEqual({ id: editorId, name: "Editor Person" });
  });
});

describe("labels", () => {
  it("adds, lists, suggests and removes, and search finds them", async () => {
    const label = word();
    const page = await makePage(editor, spaceId);
    expect(await addLabels(db(), editor, { pageId: page.id, names: [label.toUpperCase(), "Ünïcode-ok"] })).toEqual(
      [label, "ünïcode-ok"].sort(),
    );
    expect(await getPageLabels(db(), reader, page.id)).toEqual({ labels: [label, "ünïcode-ok"].sort(), mayChange: false });
    expect((await find(reader, label)).map(({ pageId }) => pageId)).toEqual([page.id]);
    expect(await suggestLabels(db(), reader, label.slice(0, 6))).toEqual([label]);
    expect((await listLabelPages(db(), reader, { name: label })).pages.map(({ id }) => id)).toEqual([page.id]);

    await removeLabel(db(), editor, { pageId: page.id, name: label });
    expect(await find(reader, label)).toEqual([]);
    expect(await suggestLabels(db(), reader, label.slice(0, 6))).toEqual([]);
  });

  it("refuses bad labels and more than 50 (D13)", async () => {
    const page = await makePage(editor, spaceId);
    for (const bad of ["two words", "", "x".repeat(51), "<b>", "a.b"]) {
      await expect(addLabels(db(), editor, { pageId: page.id, names: [bad] })).rejects.toThrow();
    }
    await addLabels(db(), editor, { pageId: page.id, names: Array.from({ length: 50 }, (_, index) => `l${index}`) });
    await expect(addLabels(db(), editor, { pageId: page.id, names: ["one-more"] })).rejects.toMatchObject({ code: "validation_failed" });
  });

  it("never suggests or lists a label used only on hidden pages (D15)", async () => {
    const label = word();
    const page = await makePage(editor, spaceId);
    await addLabels(db(), editor, { pageId: page.id, names: [label] });
    await restrict(page, "view", [{ userId: editorId }]);
    expect(await suggestLabels(db(), reader, label)).toEqual([]);
    expect((await listLabelPages(db(), reader, { name: label })).pages).toEqual([]);
    expect(await suggestLabels(db(), editor, label)).toEqual([label]);
  });

  it("a copy keeps labels; a purge removes them and everything search keeps", async () => {
    const label = word();
    const page = await makePage(editor, spaceId);
    await addLabels(db(), editor, { pageId: page.id, names: [label] });
    await setFavorite(db(), reader, { pageId: page.id, on: true });
    await recordVisit(db(), reader, { pageId: page.id });
    const copy = await copyPage(db(), editor, { pageId: page.id, parentId: null, withChildren: false, key: key() });
    expect((await getPageLabels(db(), editor, copy.id)).labels).toEqual([label]);

    const row = await pageRow(page.id);
    await trashPage(db(), editor, { pageId: page.id, expectedVersion: row.version });
    expect(await listFavorites(db(), reader)).toEqual([]);
    await purgePage(db(), editor, { spaceId, pageId: page.id });
    for (const table of [searchEntries, pageLabels, favorites, recentItems]) {
      expect(await db().select().from(table).where(eq(table.pageId, page.id))).toEqual([]);
    }
  });
});

describe("favorites and recent", () => {
  it("stars pages and spaces, privately, and lists only what is still visible (D17)", async () => {
    const page = await makePage(editor, spaceId);
    await setFavorite(db(), reader, { pageId: page.id, on: true });
    await setFavorite(db(), reader, { spaceId, on: true });
    await setFavorite(db(), reader, { pageId: page.id, on: true });
    expect(await isFavorite(db(), reader, { pageId: page.id })).toBe(true);
    expect(await isFavorite(db(), editor, { pageId: page.id })).toBe(false);
    const listed = await listFavorites(db(), reader);
    expect(listed.slice(0, 2).map(({ kind, id }) => [kind, id])).toEqual([["space", spaceId], ["page", page.id]]);

    await restrict(page, "view", [{ userId: editorId }]);
    expect((await listFavorites(db(), reader)).map(({ id }) => id)).not.toContain(page.id);
    await expect(setFavorite(db(), outsider, { pageId: page.id, on: true })).rejects.toMatchObject({ code: "not_found" });
    await setFavorite(db(), reader, { spaceId, on: false });
    expect((await listFavorites(db(), reader)).map(({ id }) => id)).not.toContain(spaceId);
  });

  it("records opened and published items, newest first, keeping 100 (D18)", async () => {
    const person = await createUser();
    const actor = await actorFor(person);
    await grant(spaceId, { type: "user", id: person.id }, "space.edit");
    const page = await makePage(actor, spaceId);
    await recordVisit(db(), actor, { spaceId });
    expect((await listRecent(db(), actor)).map(({ id }) => id)).toEqual([spaceId, page.id]);
    await recordVisit(db(), actor, { pageId: page.id });
    expect((await listRecent(db(), actor)).map(({ id }) => id)).toEqual([page.id, spaceId]);
    // A missing page records nothing and throws nothing.
    await recordVisit(db(), actor, { pageId: randomUUID() });

    const many = await createUser();
    const manyActor = await actorFor(many);
    await grant(spaceId, { type: "user", id: many.id }, "space.view");
    const shown = [];
    for (let index = 0; index < MAX_RECENT + 3; index += 1) {
      const made = await makePage(editor, spaceId);
      shown.push(made.id);
      await recordVisit(db(), manyActor, { pageId: made.id });
    }
    const kept = await db().select().from(recentItems).where(eq(recentItems.userId, many.id));
    expect(kept).toHaveLength(MAX_RECENT);
    expect(kept.map(({ pageId }) => pageId)).not.toContain(shown[0]);
    expect((await quickFind(db(), manyActor, "")).recent[0].id).toBe(shown.at(-1));
  }, 180_000);
});

describe("language", () => {
  it("rebuilds every row in the new language, and is audited (D10)", async () => {
    // A real word, so English stemming is predictable: "lanterns" stems to "lantern", "simple" keeps it whole.
    // A random word sometimes stemmed differently. Results are narrowed to this page, since the word isn't unique.
    const stem = "lantern";
    const page = await makePage(editor, spaceId, { published: false });
    await edit(editor, page.id, `${stem}s`);
    await publish(editor, page.id);
    const found = async (query: string) =>
      (await find(reader, query)).filter(({ pageId }) => pageId === page.id);
    expect(await found(stem)).toHaveLength(1);

    const admin = await actorFor(await createUser({ admin: true }));
    await expect(setSearchLanguage(db(), editor, "simple")).rejects.toMatchObject({ code: "forbidden" });
    await setSearchLanguage(db(), admin, "simple");
    try {
      expect(await found(stem)).toEqual([]);
      expect(await found(`${stem}s`)).toHaveLength(1);
      const [audited] = await db()
        .select()
        .from(auditEvents)
        .where(eq(auditEvents.event, "organization.search-language-changed"))
        .orderBy(auditEvents.occurredAt);
      expect(audited).toBeDefined();
    } finally {
      await setSearchLanguage(db(), admin, "english");
    }
    expect(await found(stem)).toHaveLength(1);
    const [organization] = await db().select().from(organizations);
    expect(organization.searchLanguage).toBe("english");
  });
});

it("reindexing builds the same rows the commands did (D11)", async () => {
  const page = await makePage(editor, spaceId);
  await addPageComment(db(), reader, { pageId: page.id, body: body(word()), key: key() });
  const before = await db().select().from(searchEntries).where(eq(searchEntries.pageId, page.id)).orderBy(searchEntries.kind);
  await db().delete(searchEntries).where(eq(searchEntries.pageId, page.id));
  const counts = await reindexAll(db());
  expect(counts.pages).toBeGreaterThan(0);
  const after = await db().select().from(searchEntries).where(eq(searchEntries.pageId, page.id)).orderBy(searchEntries.kind);
  const strip = (rows: typeof before) => rows.map((row) => ({ ...row, id: undefined }));
  expect(strip(after)).toEqual(strip(before));
  // Safe to run again.
  await reindexAll(db());
  expect(await db().select().from(searchEntries).where(eq(searchEntries.pageId, page.id))).toHaveLength(before.length);
  // It rebuilds everything the files before it made, twice.
}, 120_000);

it("nothing about a search reaches the audit log", async () => {
  const term = word();
  await search(db(), reader, { query: term });
  await quickFind(db(), reader, term);
  const rows = await db().select().from(auditEvents);
  expect(JSON.stringify(rows)).not.toContain(term);
});

it("signed-out people can't search", async () => {
  for (const work of [
    () => search(db(), null, { query: "x" }),
    () => quickFind(db(), null, "x"),
    () => quickFind(db(), null, ""),
    () => listFavorites(db(), null),
    () => listRecent(db(), null),
  ]) {
    await expect(work()).rejects.toMatchObject({ code: "unauthenticated" });
  }
});
