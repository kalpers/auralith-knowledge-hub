import { randomUUID } from "node:crypto";

import { and, eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as Y from "yjs";

import { getDatabase } from "@/db";
import {
  accessRequests,
  auditEvents,
  discardedDrafts,
  notifications,
  outboxEvents,
  pageDrafts,
  pageRestrictionMembers,
  pageRestrictions,
  pages,
  pageSlugs,
  pageVersions,
  spaces,
} from "@/db/schema";
import { requireLiveAccess } from "@/modules/collaboration/live-access";
import { fillDocument } from "@/modules/collaboration/live-document";
import { loadLiveDraft, storeLiveDraft } from "@/modules/collaboration/live-drafts";
import { deleteGroup } from "@/modules/groups/groups";
import { anonymizeUser, deactivateUser } from "@/modules/organization/users";
import {
  dismissAccessRequest,
  listAccessRequests,
  listMyPageRequests,
  requestAccess,
} from "@/modules/pages/access-requests";
import {
  copyPage,
  createPage,
  getDraft,
  getPage,
  getTree,
  MoveNeedsConfirmationError,
  movePage,
  publishPage,
} from "@/modules/pages/pages";
import {
  getRestrictions,
  listHiddenRestrictions,
  removeRestriction,
  setRestriction,
} from "@/modules/pages/restrictions";
import { SCHEMA_VERSION } from "@/modules/pages/schema-version";
import { listTrash, purgeOldTrash, purgePage, restorePage, trashPage } from "@/modules/pages/trash";
import type { TreeNode } from "@/modules/pages/tree";
import type { Actor } from "@/modules/permissions/authorize";

import { ownerDb } from "../../helpers/owner-database";
import { actorFor, auditOf, createUser } from "../../helpers/accounts";
import { contentOf, draftRow, edit, key, makePage, pageRow, publish, restrict, write } from "../../helpers/pages";
import { createGroupRow, createPersonalSpaceRow, createSbuRow, createSpaceRow, grant } from "../../helpers/spaces";

const db = () => getDatabase();
const conflict = { code: "conflict" };
const notFound = { code: "not_found" };
const forbidden = { code: "forbidden" };
const invalid = { code: "validation_failed" };

type User = Awaited<ReturnType<typeof createUser>>;
let adminUser: User;
let admin: Actor;
let editorUser: User;
let editor: Actor;
let readerUser: User;
let reader: Actor;
let spaceId: string;

beforeEach(async () => {
  adminUser = await createUser();
  editorUser = await createUser();
  readerUser = await createUser();
  [admin, editor, reader] = [
    await actorFor(adminUser),
    await actorFor(editorUser),
    await actorFor(readerUser),
  ];
  const sbu = await createSbuRow([], [adminUser]);
  spaceId = (await createSpaceRow(sbu.id)).id;
  await grant(spaceId, { type: "user", id: editorUser.id }, "space.edit", "space.delete", "space.comment");
  await grant(spaceId, { type: "user", id: readerUser.id }, "space.view");
});

const get = async (actor: Actor, slug: string) => {
  const result = await getPage(db(), actor, { spaceId, slug });
  if (result.redirectTo !== undefined) throw new Error(`Redirected to ${result.redirectTo}`);
  return result;
};
const titles = (nodes: TreeNode[]): unknown[] =>
  nodes.map((node) => (node.children.length ? [node.title, titles(node.children)] : node.title));
const tree = async (actor: Actor) => titles(await getTree(db(), actor, spaceId));
const page = (title: string, parentId?: string, published = true) =>
  makePage(editor, spaceId, { title, parentId, published });
const trash = async (pageId: string, actor = editor) =>
  trashPage(db(), actor, { pageId, expectedVersion: (await pageRow(pageId)).version });
const move = (
  pageId: string,
  parentId: string | null,
  options: { before?: string; confirmed?: boolean; actor?: Actor; key?: string } = {},
) =>
  movePage(db(), options.actor ?? editor, {
    pageId,
    parentId,
    beforePageId: options.before ?? null,
    confirmed: options.confirmed ?? false,
    key: options.key ?? key(),
  });
const setOwn = async (
  actor: Actor,
  pageId: string,
  kind: "view" | "edit",
  userIds: string[],
  groupIds: string[] = [],
) =>
  setRestriction(db(), actor, {
    pageId,
    kind,
    members: { userIds, groupIds },
    expectedVersion: (await pageRow(pageId)).version,
  });
const noticesOf = async (userId: string) =>
  (await db().select().from(notifications).where(eq(notifications.userId, userId))).map(
    ({ kind }) => kind,
  );

describe("writing and publishing", () => {
  it("shows readers the published version only", async () => {
    const created = await createPage(db(), editor, { spaceId, parentId: null, title: "Plan" });
    await expect(get(reader, "plan")).rejects.toMatchObject(notFound);
    await edit(editor, created.id, "first");
    await publish(editor, created.id);
    await edit(editor, created.id, "secret draft", "Secret title");
    const seen = await get(reader, "plan");
    expect(seen.page).toMatchObject({ title: "Plan", hasUnpublishedChanges: false });
    expect(JSON.stringify(seen)).not.toMatch(/secret/i);
    expect((await get(editor, "plan")).page.hasUnpublishedChanges).toBe(true);
    expect(JSON.stringify(await getTree(db(), reader, spaceId))).not.toMatch(/secret/i);
    await expect(getDraft(db(), reader, { spaceId, slug: "plan" })).rejects.toMatchObject(forbidden);
  });

  it("stores each publish as a numbered version with its contributors", async () => {
    const { id } = await page("Plan");
    await edit(editor, id, "one");
    await edit(admin, id, "two");
    await publishPage(db(), admin, {
      pageId: id,
      note: "Why",
      key: key(),
    });
    const versions = await db()
      .select()
      .from(pageVersions)
      .where(eq(pageVersions.pageId, id))
      .orderBy(pageVersions.number);
    expect(versions.map(({ number }) => number)).toEqual([1, 2]);
    expect(versions[1]).toMatchObject({ note: "Why", publishedByUserId: adminUser.id, schemaVersion: SCHEMA_VERSION });
    expect([...versions[1].contributorUserIds].sort()).toEqual([editorUser.id, adminUser.id].sort());
    expect(await auditOf(id)).toEqual(["pages.created", "pages.published", "pages.published"]);
    const events = await db().select().from(auditEvents).where(eq(auditEvents.targetId, id));
    expect(JSON.stringify(events)).not.toMatch(/Plan|Why|two/);
    expect(events.every(({ sbuId }) => sbuId !== null)).toBe(true);
  });

  it("keeps both of two simultaneous edits", async () => {
    const { id } = await page("Plan");
    const draftKey = { pageId: id, generation: 1 };
    // Both load before either stores, so neither has seen the other's text.
    const copies = [];
    for (const [actor, value] of [[editor, "one"], [admin, "two"]] as const) {
      const document = new Y.Doc();
      const last = (await loadLiveDraft(db(), draftKey, document))!;
      fillDocument(document, "", contentOf(value));
      copies.push({ actor, document, last });
    }
    await Promise.all(
      copies.map(({ actor, document, last }) =>
        storeLiveDraft(db(), draftKey, document, last, [actor.userId]),
      ),
    );
    const draft = await draftRow(id);
    expect(JSON.stringify(draft.content)).toMatch(/one.*two|two.*one/);
    expect([...draft.editorUserIds].sort()).toEqual([editorUser.id, adminUser.id].sort());
  });

  it("refuses to publish or copy a draft that isn't valid", async () => {
    const { id } = await page("Plan", undefined, false);
    await write(editor, id, contentOf("x"));
    await db().update(pageDrafts).set({ content: null }).where(eq(pageDrafts.pageId, id));
    await expect(publish(editor, id)).rejects.toMatchObject(invalid);
    await expect(
      copyPage(db(), editor, { pageId: id, parentId: null, withChildren: false, key: key() }),
    ).rejects.toMatchObject(invalid);
  });

  it("publishes once for a repeated or simultaneous request, and refuses when nothing changed", async () => {
    const { id } = await page("Plan");
    await edit(editor, id, "new");
    const input = { pageId: id, note: null, key: key() };
    await Promise.all([1, 2, 3].map(() => publishPage(db(), editor, input)));
    expect((await pageRow(id)).currentVersion).toBe(2);
    await expect(publish(editor, id)).rejects.toMatchObject(conflict);
  });

  it("refuses to change or delete a version", async () => {
    const { id } = await page("Plan");
    const refused = async (statement: ReturnType<typeof sql>) =>
      expect(
        await ownerDb().execute(statement).then(
          () => "allowed",
          (error: Error) => (error.cause as { code: string }).code,
        ),
      ).toBe("23001");
    await refused(sql`update page_versions set title = 'x' where page_id = ${id}`);
    await refused(sql`delete from page_versions where page_id = ${id}`);
    await refused(sql`truncate page_versions`);
    await refused(sql`truncate pages cascade`);
    // The purge setting for one page doesn't open another's versions.
    const other = await page("Other");
    await refused(sql`with s as (select set_config('auralith.purging_page', ${other.id}, true)) delete from page_versions where page_id = ${id} and (select true from s)`);
  });

  it("rolls back a publish that fails late", async () => {
    const taken = await page("Taken");
    const { id } = await page("Plan");
    await edit(editor, id, "new", taken.title);
    await expect(publish(editor, id)).rejects.toMatchObject(conflict);
    expect((await pageRow(id)).currentVersion).toBe(1);
    expect((await draftRow(id)).editorUserIds).toHaveLength(1);
  });
});

describe("titles and addresses", () => {
  it("are unique in a space whatever their case, even when created at once", async () => {
    const create = (title: string) => createPage(db(), editor, { spaceId, parentId: null, title });
    const results = await Promise.allSettled([create("Same Title"), create("same title"), create("SAME-TITLE")]);
    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    const other = await createSpaceRow((await createSbuRow([], [editorUser])).id);
    await createPage(db(), editor, { spaceId: other.id, parentId: null, title: "Same Title" });
  });

  it("keep one when two pages are published with the same new title at once", async () => {
    const [a, b] = [await page("A one"), await page("B one")];
    await edit(editor, a.id, "x", "Shared");
    await edit(editor, b.id, "x", "Shared");
    const results = await Promise.allSettled([publish(editor, a.id), publish(editor, b.id)]);
    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
  });

  it("redirect from old ones until another page takes them", async () => {
    const { id } = await page("Old name");
    await edit(editor, id, "x", "New name");
    await publish(editor, id);
    expect(await getPage(db(), reader, { spaceId, slug: "old-name" })).toEqual({
      redirectTo: `/spaces/${spaceId}/pages/new-name`,
    });
    const taker = await page("Old name");
    expect((await get(reader, "old-name")).page.id).toBe(taker.id);
    expect(await db().select().from(pageSlugs).where(eq(pageSlugs.pageId, id))).toHaveLength(0);
  });

  it("don't redirect people who can't view the page, or to the trash", async () => {
    const hidden = await page("Old secret");
    await edit(editor, hidden.id, "x", "New secret");
    await publish(editor, hidden.id);
    await restrict(hidden, "view", [{ userId: editorUser.id }]);
    const gone = await page("Old gone");
    await edit(editor, gone.id, "x", "New gone");
    await publish(editor, gone.id);
    await trash(gone.id);
    for (const slug of ["old-secret", "new-secret", "old-gone", "new-gone", "never-was"]) {
      await expect(getPage(db(), reader, { spaceId, slug })).rejects.toMatchObject({
        code: "not_found",
        message: "Not found or no access.",
      });
    }
  });

  it("work in other languages", async () => {
    const created = await page("会议记录");
    expect((await get(reader, "会议记录")).page.id).toBe(created.id);
  });
});

describe("links between pages", () => {
  it("follow renames, and give nothing for hidden, trashed or missing pages", async () => {
    const [open, hidden, gone] = [await page("Open"), await page("Hidden"), await page("Gone")];
    const source = await page("Source");
    await write(editor, source.id, {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [open.id, hidden.id, gone.id, randomUUID()].map((pageId) => ({
            type: "text" as const,
            text: "link",
            marks: [{ type: "pageLink" as const, attrs: { pageId } }],
          })),
        },
      ],
    });
    await publish(editor, source.id);
    await edit(editor, open.id, "x", "Opened");
    await publish(editor, open.id);
    await restrict(hidden, "view", [{ userId: editorUser.id }]);
    await trash(gone.id);
    expect((await get(reader, "source")).links).toEqual({
      [open.id]: `/spaces/${spaceId}/pages/opened`,
    });
  });
});

describe("the tree", () => {
  it("shows published children under the nearest visible ancestor", async () => {
    const top = await page("Top");
    const draft = await page("Draft", top.id, false);
    await page("Child", draft.id);
    expect(await tree(reader)).toEqual([["Top", ["Child"]]]);
    expect(await tree(editor)).toEqual([["Top", [["Draft", ["Child"]]]]]);
    const child = await get(reader, "child");
    expect(child.breadcrumbs.map(({ title }) => title)).toEqual(["Top"]);
    expect((await get(reader, "top")).children.map(({ title }) => title)).toEqual(["Child"]);
  });

  it("moves pages into place, in order", async () => {
    const [a, b, c] = [await page("A"), await page("B"), await page("C")];
    await move(c.id, null, { before: a.id });
    expect(await tree(reader)).toEqual(["C", "A", "B"]);
    await move(a.id, b.id);
    await move(c.id, b.id, { before: a.id });
    expect(await tree(reader)).toEqual([["B", ["C", "A"]]]);
  });

  it("refuses cycles, other spaces, trashed parents and siblings from elsewhere", async () => {
    const [a, other] = [await page("A"), await page("Other")];
    const b = await page("B", a.id);
    await expect(move(a.id, b.id)).rejects.toMatchObject(invalid);
    await expect(move(a.id, a.id)).rejects.toMatchObject(invalid);
    await expect(move(other.id, null, { before: b.id })).rejects.toMatchObject(notFound);
    const elsewhere = await createSpaceRow((await createSbuRow([], [editorUser])).id);
    const foreign = await makePage(editor, elsewhere.id);
    await expect(move(a.id, foreign.id)).rejects.toMatchObject(notFound);
    await trash(other.id);
    await expect(move(a.id, other.id)).rejects.toMatchObject(notFound);
    // The database refuses it too.
    await expect(
      db().update(pages).set({ parentId: foreign.id }).where(eq(pages.id, a.id)),
    ).rejects.toThrow();
  });

  it("stays a tree when pages are moved into each other at once", async () => {
    for (let i = 0; i < 5; i += 1) {
      const [a, b] = [await page(`A${i}`), await page(`B${i}`)];
      const results = await Promise.allSettled([move(a.id, b.id), move(b.id, a.id)]);
      expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    }
  });

  it("repeats a move with the same key only once", async () => {
    const [a, b] = [await page("A"), await page("B")];
    const again = key();
    await move(a.id, b.id, { key: again });
    await move(a.id, null);
    await move(a.id, b.id, { key: again });
    expect((await pageRow(a.id)).parentId).toBeNull();
  });

  it("needs edit on the page and the new parent", async () => {
    const [a, b] = [await page("A"), await page("B")];
    await restrict(b, "edit", [{ userId: adminUser.id }]);
    await expect(move(a.id, b.id)).rejects.toMatchObject(forbidden);
    await expect(move(b.id, a.id)).rejects.toMatchObject(forbidden);
    await expect(move(a.id, null, { actor: reader })).rejects.toMatchObject(forbidden);
    await expect(
      createPage(db(), editor, { spaceId, parentId: b.id, title: "Below B" }),
    ).rejects.toMatchObject(forbidden);
  });
});

describe("nothing widens access", () => {
  it("leaving a restricted parent needs confirmation and edit on it", async () => {
    const parent = await page("Parent");
    const child = await page("Child", parent.id);
    await restrict(parent, "view", [{ userId: editorUser.id }, { userId: adminUser.id }]);
    await expect(move(child.id, null)).rejects.toBeInstanceOf(MoveNeedsConfirmationError);
    await restrict(parent, "edit", [{ userId: adminUser.id }]);
    await expect(move(child.id, null, { confirmed: true })).rejects.toMatchObject(forbidden);
    await expect(get(reader, "child")).rejects.toMatchObject(notFound);
    await move(child.id, null, { confirmed: true, actor: admin });
    expect((await get(reader, "child")).page.title).toBe("Child");
  });

  it("a move that stays under the restriction needs no confirmation", async () => {
    const parent = await page("Parent");
    const [a, b] = [await page("A", parent.id), await page("B", parent.id)];
    await restrict(parent, "view", [{ userId: editorUser.id }]);
    await move(a.id, b.id);
    await expect(get(reader, "a")).rejects.toMatchObject(notFound);
  });

  it("deleting a restricted parent keeps its children restricted", async () => {
    const top = await page("Top");
    const parent = await page("Parent", top.id);
    const child = await page("Child", parent.id);
    const below = await page("Below", child.id);
    await restrict(parent, "view", [{ userId: editorUser.id }]);
    await restrict(child, "view", [{ userId: editorUser.id }, { userId: readerUser.id }]);
    await trash(parent.id);
    expect((await pageRow(child.id)).parentId).toBe(top.id);
    expect(await tree(reader)).toEqual(["Top"]);
    for (const slug of ["child", "below"]) {
      await expect(get(reader, slug)).rejects.toMatchObject(notFound);
    }
    const { restrictions } = await getRestrictions(db(), editor, child.id);
    expect(restrictions.map(({ source }) => source).sort()).toEqual(["kept", "own"]);
    expect((await getRestrictions(db(), editor, below.id)).restrictions).toHaveLength(0);
    // Removing the kept one is a choice someone makes.
    await removeRestriction(db(), editor, { restrictionId: restrictions.find(({ source }) => source === "kept")!.id, emailEnabled: false });
    expect((await get(reader, "child")).page.title).toBe("Child");
  });

  it("deleting several levels keeps every restriction once", async () => {
    const a = await page("A");
    const b = await page("B", a.id);
    const c = await page("C", b.id);
    await restrict(a, "view", [{ userId: editorUser.id }]);
    await restrict(b, "view", [{ userId: editorUser.id }]);
    await trash(a.id);
    await trash(b.id);
    await expect(get(reader, "c")).rejects.toMatchObject(notFound);
    expect((await getRestrictions(db(), editor, c.id)).restrictions).toHaveLength(1);
  });

  it("restoring keeps what applied, even when the parent is gone", async () => {
    const parent = await page("Parent");
    const child = await page("Child", parent.id);
    await restrict(parent, "view", [{ userId: editorUser.id }]);
    await trash(child.id);
    await trash(parent.id);
    await purgePage(db(), admin, { spaceId, pageId: parent.id });
    await restorePage(db(), admin, { spaceId, pageId: child.id });
    expect((await pageRow(child.id)).parentId).toBeNull();
    await expect(get(reader, "child")).rejects.toMatchObject(notFound);
    expect((await get(editor, "child")).page.title).toBe("Child");
  });

  it("copies keep the original's and its ancestors' view restrictions", async () => {
    const parent = await page("Parent");
    const source = await page("Source", parent.id);
    await restrict(parent, "view", [{ userId: editorUser.id }]);
    const { id } = await copyPage(db(), editor, {
      pageId: source.id,
      parentId: null,
      withChildren: false,
      key: key(),
    });
    await publish(editor, id);
    await expect(get(reader, "copy-of-source")).rejects.toMatchObject(notFound);
    expect((await get(editor, "copy-of-source")).page.title).toBe("Copy of Source");
  });

  it("a deleted group leaves a restriction that excludes everyone", async () => {
    const organizationAdmin = await actorFor(await createUser({ admin: true }));
    const group = await createGroupRow(null, [readerUser, editorUser]);
    const secret = await page("Secret");
    await restrict(secret, "view", [{ groupId: group.id }]);
    await get(reader, "secret");
    await deleteGroup(db(), organizationAdmin, group.id);
    await expect(get(reader, "secret")).rejects.toMatchObject(notFound);
    const [hidden] = await listHiddenRestrictions(db(), admin, spaceId);
    await removeRestriction(db(), admin, { restrictionId: hidden.id, emailEnabled: false });
    await get(reader, "secret");
  });

  it("anonymizing removes the person from restrictions and their requests", async () => {
    const organizationAdmin = await actorFor(await createUser({ admin: true }));
    const secret = await page("Secret");
    await restrict(secret, "view", [{ userId: editorUser.id }, { userId: readerUser.id }]);
    const outsider = await createUser();
    await requestAccess(db(), await actorFor(outsider), { spaceId, slug: "secret", note: "me", emailEnabled: false });
    for (const user of [readerUser, outsider]) {
      await deactivateUser(db(), organizationAdmin, user.id);
      await anonymizeUser(db(), organizationAdmin, user.id);
    }
    expect(
      await db().select().from(pageRestrictionMembers).where(eq(pageRestrictionMembers.userId, readerUser.id)),
    ).toHaveLength(0);
    expect(
      await db().select().from(accessRequests).where(eq(accessRequests.requesterUserId, outsider.id)),
    ).toHaveLength(0);
  });
});

describe("copying", () => {
  const copy = (pageId: string, parentId: string | null, withChildren = true, actor = editor, again = key()) =>
    copyPage(db(), actor, { pageId, parentId, withChildren, key: again });

  it("copies the published text, skips hidden branches and leaves copies unpublished", async () => {
    const top = await page("Top");
    await edit(editor, top.id, "published text");
    await publish(editor, top.id);
    await edit(admin, top.id, "admin draft");
    const hidden = await page("Hidden", top.id);
    await page("Under hidden", hidden.id);
    await page("Child", top.id);
    await restrict(hidden, "view", [{ userId: adminUser.id }]);
    await copy(top.id, null);
    expect(await tree(reader)).toEqual([["Top", ["Child"]]]);
    expect(await tree(editor)).toEqual([["Top", ["Child"]], ["Copy of Top", ["Copy of Child"]]]);
    const draft = await draftRow((await get(editor, "copy-of-top")).page.id);
    expect(JSON.stringify(draft.content)).toContain("published text");
    expect((await get(editor, "copy-of-top")).copiedFrom?.title).toBe("Top");
  });

  it("shows where it came from only to people who can view the original", async () => {
    const top = await page("Top");
    const { id } = await copy(top.id, null, false);
    await publish(editor, id);
    expect((await get(reader, "copy-of-top")).copiedFrom?.title).toBe("Top");
    await restrict(top, "view", [{ userId: editorUser.id }]);
    expect((await get(reader, "copy-of-top")).copiedFrom).toBeUndefined();
  });

  it("numbers repeated copies, copies once per key and works below itself", async () => {
    const top = await page("Top");
    const again = key();
    const first = await copy(top.id, top.id, true, editor, again);
    expect(await copy(top.id, top.id, true, editor, again)).toEqual(first);
    await copy(top.id, null, false);
    expect(await tree(editor)).toEqual([["Top", ["Copy of Top"]], "Copy of Top 2"]);
  });

  it("makes a usable title from a very long one", async () => {
    const long = await page("ﷺ ".repeat(66).trim());
    await copy(long.id, null, false);
    await copy(long.id, null, false);
    expect((await tree(editor)) as string[]).toHaveLength(3);
  });

  it("needs edit where the copy goes", async () => {
    const top = await page("Top");
    await expect(copy(top.id, null, false, reader)).rejects.toMatchObject(forbidden);
  });
});

describe("trash", () => {
  it("moves children up, frees the address and comes back to its place", async () => {
    const top = await page("Top");
    const middle = await page("Middle", top.id);
    await page("Bottom", middle.id);
    await trash(middle.id);
    expect(await tree(reader)).toEqual([["Top", ["Bottom"]]]);
    const replacement = await page("Middle");
    await expect(restorePage(db(), admin, { spaceId, pageId: middle.id })).rejects.toMatchObject(conflict);
    await restorePage(db(), admin, { spaceId, pageId: middle.id, newTitle: "Middle again" });
    expect((await pageRow(middle.id)).parentId).toBe(top.id);
    expect((await get(reader, "middle-again")).page.title).toBe("Middle again");
    expect((await get(reader, "middle")).page.id).toBe(replacement.id);
    expect((await draftRow(middle.id)).title).toBe("Middle again");
  });

  it("needs delete permission, and a version check", async () => {
    const { id, version } = await page("Page");
    await expect(trash(id, reader)).rejects.toMatchObject(forbidden);
    await expect(trashPage(db(), editor, { pageId: id, expectedVersion: version + 1 })).rejects.toMatchObject(conflict);
  });

  it("shows admins only titles of pages they could view", async () => {
    const [open, secret] = [await page("Open"), await page("Secret")];
    const parent = await page("Parent");
    const inherited = await page("Inherited", parent.id);
    for (const item of [secret, parent]) await restrict(item, "view", [{ userId: editorUser.id }]);
    const draft = await page("Draft only", undefined, false);
    await restrict(draft, "edit", [{ userId: editorUser.id }]);
    for (const item of [open, secret, inherited, draft]) await trash(item.id);
    const listed = await listTrash(db(), admin, spaceId);
    expect(Object.fromEntries(listed.map(({ id, title }) => [id, title]))).toEqual({
      [open.id]: "Open",
      [secret.id]: null,
      [inherited.id]: null,
      [draft.id]: null,
    });
    await expect(listTrash(db(), editor, spaceId)).rejects.toMatchObject(forbidden);
  });

  it("purging deletes everything stored with the page, and keeps audit", async () => {
    const { id } = await page("Page");
    await edit(editor, id, "x", "Renamed");
    await publish(editor, id);
    await setOwn(editor, id, "view", [editorUser.id]);
    await requestAccess(db(), reader, { spaceId, slug: "renamed", note: "", emailEnabled: false });
    const copied = await copyPage(db(), editor, { pageId: id, parentId: null, withChildren: false, key: key() });
    await trash(id);
    await purgePage(db(), admin, { spaceId, pageId: id });
    expect(await pageRow(id)).toBeUndefined();
    expect((await pageRow(copied.id)).copiedFromPageId).toBeNull();
    for (const table of [pageVersions, pageSlugs, pageRestrictions, accessRequests, discardedDrafts, pageDrafts]) {
      expect(await db().select().from(table).where(eq(table.pageId, id))).toHaveLength(0);
    }
    expect(await auditOf(id)).toContain("pages.purged");
    await expect(restorePage(db(), admin, { spaceId, pageId: id })).rejects.toMatchObject(notFound);
  });

  it("never purges a page that isn't in the trash, or is in another space", async () => {
    const { id } = await page("Page");
    await expect(purgePage(db(), admin, { spaceId, pageId: id })).rejects.toMatchObject(notFound);
    const other = await createSpaceRow((await createSbuRow([], [adminUser])).id);
    await trash(id);
    await expect(purgePage(db(), admin, { spaceId: other.id, pageId: id })).rejects.toMatchObject(notFound);
  });

  it("empties after 90 days", async () => {
    const [old, recent] = [await page("Old"), await page("Recent")];
    const below = await page("Below", old.id);
    await trash(below.id);
    await trash(old.id);
    await trash(recent.id);
    const age = (id: string, days: number) =>
      db()
        .update(pages)
        .set({ trashedAt: sql`clock_timestamp() - make_interval(days => ${days})` })
        .where(eq(pages.id, id));
    await age(old.id, 91);
    await age(recent.id, 89);
    expect(await purgeOldTrash(db())).toBeGreaterThanOrEqual(1);
    expect(await pageRow(old.id)).toBeUndefined();
    expect(await pageRow(recent.id)).toBeDefined();
    expect((await pageRow(below.id)).parentId).toBeNull();
    const [event] = await db()
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.targetId, old.id), eq(auditEvents.event, "pages.purged")));
    expect(event).toMatchObject({ actorType: "system", actorUserId: null });
  });
});

describe("restrictions", () => {
  it("hide a page and what is below it at once", async () => {
    const top = await page("Top");
    await page("Child", top.id);
    await setOwn(editor, top.id, "view", [editorUser.id]);
    expect(await tree(reader)).toEqual([]);
    expect(await tree(admin)).toEqual([]);
    expect(await tree(editor)).toEqual([["Top", ["Child"]]]);
  });

  it("can't lock out the person setting them, or be empty", async () => {
    const { id } = await page("Page");
    for (const kind of ["view", "edit"] as const) {
      await expect(setOwn(editor, id, kind, [adminUser.id])).rejects.toMatchObject(invalid);
      await expect(setOwn(editor, id, kind, [])).rejects.toMatchObject(invalid);
    }
    expect((await getRestrictions(db(), editor, id)).restrictions).toHaveLength(0);
    const group = await createGroupRow(null, [editorUser]);
    await setOwn(editor, id, "view", [], [group.id]);
    await setOwn(editor, id, "view", [editorUser.id, adminUser.id]);
    expect((await getRestrictions(db(), editor, id)).restrictions).toHaveLength(1);
  });

  it("refuse unknown or inactive people, other SBUs' groups and stale forms", async () => {
    const { id, version } = await page("Page");
    const gone = await createUser({ status: "deactivated" });
    const foreign = await createGroupRow((await createSbuRow()).id);
    await expect(setOwn(editor, id, "view", [editorUser.id, gone.id])).rejects.toMatchObject(notFound);
    await expect(setOwn(editor, id, "view", [editorUser.id], [foreign.id])).rejects.toMatchObject(notFound);
    await setOwn(editor, id, "view", [editorUser.id]);
    await expect(
      setRestriction(db(), editor, {
        pageId: id,
        kind: "view",
        members: { userIds: [editorUser.id], groupIds: [] },
        expectedVersion: version,
      }),
    ).rejects.toMatchObject(conflict);
  });

  it("can be removed by a space admin who can't open the page, which tells the owner", async () => {
    const secret = await page("Secret");
    await setOwn(editor, secret.id, "view", [editorUser.id]);
    const listed = await listHiddenRestrictions(db(), admin, spaceId);
    expect(listed).toMatchObject([{ kind: "view", title: null, setBy: "Test Person" }]);
    expect(JSON.stringify(listed)).not.toContain("Secret");
    await expect(removeRestriction(db(), reader, { restrictionId: listed[0].id, emailEnabled: false })).rejects.toMatchObject(notFound);
    await removeRestriction(db(), admin, { restrictionId: listed[0].id, emailEnabled: false });
    expect(await noticesOf(editorUser.id)).toEqual(["restriction_removed"]);
    const [event] = await db()
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.targetId, secret.id), eq(auditEvents.event, "pages.restriction-removed")));
    expect(event.details).toEqual({ kind: "view", source: "own", byAdministrator: true });
    expect((await get(reader, "secret")).page.title).toBe("Secret");
  });

  it("removed by an editor tell no one", async () => {
    const { id } = await page("Page");
    await setOwn(editor, id, "edit", [editorUser.id]);
    const [own] = (await getRestrictions(db(), editor, id)).restrictions;
    await removeRestriction(db(), editor, { restrictionId: own.id, emailEnabled: false });
    expect(await noticesOf(editorUser.id)).toEqual([]);
  });
});

describe("access requests", () => {
  const ask = (actor: Actor, slug: string, note = "please") => requestAccess(db(), actor, { spaceId, slug, note, emailEnabled: false });

  it("reach admins, and the owner when a restriction is in the way", async () => {
    const secret = await page("Secret");
    await setOwn(editor, secret.id, "view", [editorUser.id]);
    await ask(reader, "secret");
    await ask(reader, "secret", "again");
    expect(await listAccessRequests(db(), admin, spaceId)).toMatchObject([{ title: null, note: "please" }]);
    expect(await noticesOf(adminUser.id)).toEqual(["access_requested"]);
    expect(await noticesOf(editorUser.id)).toEqual(["access_requested"]);
    const [mine] = await listMyPageRequests(db(), editor, secret.id);
    await dismissAccessRequest(db(), editor, mine.id);
    await expect(dismissAccessRequest(db(), admin, mine.id)).rejects.toMatchObject(notFound);
    expect(await listAccessRequests(db(), admin, spaceId)).toEqual([]);
    expect(JSON.stringify(await db().select().from(outboxEvents))).not.toContain("access_requested");
  });

  it("from outside the space reach admins only, with the title they can view", async () => {
    await page("Plain");
    await ask(await actorFor(await createUser()), "plain");
    expect(await listAccessRequests(db(), admin, spaceId)).toMatchObject([{ title: "Plain" }]);
    expect(await noticesOf(editorUser.id)).toEqual([]);
    expect(await noticesOf(readerUser.id)).toEqual([]);
  });

  it("reach the owner of a personal space", async () => {
    const own = await createPersonalSpaceRow(editorUser);
    await makePage(editor, own.id, { title: "Mine" });
    await requestAccess(db(), reader, { spaceId: own.id, slug: "mine", note: "", emailEnabled: false });
    expect(await noticesOf(editorUser.id)).toEqual(["access_requested"]);
  });

  it("answer the same and do nothing for pages that are missing, trashed or already visible", async () => {
    const gone = await page("Gone");
    await trash(gone.id);
    await page("Open");
    for (const slug of ["never", "gone", "open"]) expect(await ask(reader, slug)).toBeUndefined();
    await expect(
      requestAccess(db(), reader, { spaceId: randomUUID(), slug: "x", note: "", emailEnabled: false }),
    ).resolves.toBeUndefined();
    expect(await db().select().from(accessRequests).where(eq(accessRequests.requesterUserId, readerUser.id))).toEqual([]);
  });

  it("are one per page at once, and at most 20 open", async () => {
    const first = await page("Page 0");
    await restrict(first, "view", [{ userId: editorUser.id }]);
    await Promise.all([1, 2, 3].map(() => ask(reader, "page-0")));
    for (let i = 1; i <= 21; i += 1) {
      const item = await page(`Page ${i}`);
      await restrict(item, "view", [{ userId: editorUser.id }]);
      await ask(reader, `page-${i}`);
    }
    expect(
      await db().select().from(accessRequests).where(eq(accessRequests.requesterUserId, readerUser.id)),
    ).toHaveLength(20);
  });
});

it("archived spaces are read only", async () => {
  const { id } = await page("Page");
  await db().update(spaces).set({ status: "archived" }).where(eq(spaces.id, spaceId));
  expect((await get(reader, "page")).page.title).toBe("Page");
  await expect(
    requireLiveAccess(db(), editor, { pageId: id, generation: 1 }),
  ).rejects.toMatchObject(forbidden);
  await expect(move(id, null)).rejects.toMatchObject(forbidden);
  await expect(trash(id)).rejects.toMatchObject(forbidden);
  await expect(createPage(db(), admin, { spaceId, parentId: null, title: "New" })).rejects.toMatchObject(forbidden);
});
