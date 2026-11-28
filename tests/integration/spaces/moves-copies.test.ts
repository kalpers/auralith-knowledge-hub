import { randomUUID } from "node:crypto";

import { and, eq, inArray, isNull } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";

import { getDatabase } from "@/db";
import {
  auditEvents,
  favorites,
  files,
  pageLabels,
  pages,
  pageVersions,
  spaceGrants,
  spaceRequests,
  spaces,
  templates,
  users,
} from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import { requireLiveAccess } from "@/modules/collaboration/live-access";
import { addPageComment } from "@/modules/comments/comments";
import { SCHEMA_VERSION } from "@/modules/pages/content";
import { copyPage, getPage, getTree } from "@/modules/pages/pages";
import { removeRestriction } from "@/modules/pages/restrictions";
import { listTrash, restorePage, trashPage } from "@/modules/pages/trash";
import type { Actor } from "@/modules/permissions/authorize";
import { addLabels } from "@/modules/search/labels";
import { setFavorite } from "@/modules/search/personal-lists";
import { search } from "@/modules/search/search";
import { deleteSpace, listArchivedSpaces } from "@/modules/spaces/space-admin";
import {
  approveSpaceMove,
  cancelSpaceRequest,
  countWaitingRequests,
  declineSpaceRequest,
  listSpaceRequests,
  requestSpaceMove,
} from "@/modules/spaces/space-requests";
import { archiveSpace, reactivateSpace } from "@/modules/spaces/space-status";
import { getSpace, listPlacementSpaces } from "@/modules/spaces/spaces";
import { acceptSpaceCopy, COPY_NOTE, requestSpaceCopy } from "@/workflows/copy-space";
import { purgeDeletingSpaces } from "@/workflows/delete-space";
import { MoveBlockedError, movePageToSpace, previewMoveToSpace, TitleClashError } from "@/workflows/move-page";
import { carryOutSpaceMove } from "@/workflows/move-space";

import { actorFor, auditOf, createUser } from "../../helpers/accounts";
import { testDisk, upload } from "../../helpers/files";
import { edit, key, makePage, pageRow, restrict } from "../../helpers/pages";
import { createGroupRow, createPersonalSpaceRow, createSbuRow, createSpaceRow, grant } from "../../helpers/spaces";

const db = () => getDatabase();
const words = (value: string) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: value }] }] });

async function codeOf(work: Promise<unknown>): Promise<string> {
  try {
    await work;
    return "allowed";
  } catch (error) {
    if (error instanceof AppError) return error.code;
    throw error;
  }
}

async function spaceRow(id: string) {
  return (await db().select().from(spaces).where(eq(spaces.id, id)))[0];
}

async function grantsOf(spaceId: string) {
  return db().select().from(spaceGrants).where(eq(spaceGrants.spaceId, spaceId));
}

/** Two SBUs, each with an admin and a member, and a space in each. */
async function world() {
  const [adminA, memberA, adminB, memberB, orgAdmin] = [
    await createUser({ name: "Admin A" }),
    await createUser({ name: "Member A" }),
    await createUser({ name: "Admin B" }),
    await createUser({ name: "Member B" }),
    await createUser({ name: "Org Admin", admin: true }),
  ];
  const sbuA = await createSbuRow([memberA], [adminA]);
  const sbuB = await createSbuRow([memberB], [adminB]);
  const spaceA = await createSpaceRow(sbuA.id);
  const spaceB = await createSpaceRow(sbuB.id);
  for (const [space, sbu] of [[spaceA, sbuA], [spaceB, sbuB]] as const) {
    await grant(space.id, { type: "sbu", id: sbu.id }, "space.view", "space.comment", "space.edit");
  }
  return {
    sbuA,
    sbuB,
    spaceA,
    spaceB,
    adminA: await actorFor(adminA),
    memberA: await actorFor(memberA),
    adminB: await actorFor(adminB),
    memberB: await actorFor(memberB),
    orgAdmin: await actorFor(orgAdmin),
    people: { adminA, memberA, adminB, memberB, orgAdmin },
  };
}

/** Someone who can delete in one space and create in another. */
async function mover(from: string, to: string) {
  const person = await createUser({ name: "Mover" });
  await grant(from, { type: "user", id: person.id }, "space.edit", "space.delete");
  await grant(to, { type: "user", id: person.id }, "space.edit");
  return { person, actor: await actorFor(person) };
}

const move = (actor: Actor, pageId: string, spaceId: string, extra: { parentId?: string; titles?: Record<string, string>; key?: string } = {}) =>
  movePageToSpace(db(), actor, { pageId, spaceId, parentId: extra.parentId ?? null, titles: extra.titles ?? {}, key: extra.key ?? key() });

describe("moving a page to another space (2.4, 2.10)", () => {
  let w: Awaited<ReturnType<typeof world>>;
  let m: Awaited<ReturnType<typeof mover>>;
  beforeEach(async () => {
    w = await world();
    m = await mover(w.spaceA.id, w.spaceB.id);
  });

  it("takes every child page, with history, files, comments and labels, and keeps old addresses", async () => {
    const top = await makePage(m.actor, w.spaceA.id, { title: `Top ${randomUUID()}` });
    const child = await makePage(m.actor, w.spaceA.id, { parentId: top.id, title: `Child ${randomUUID()}` });
    const grandchild = await makePage(m.actor, w.spaceA.id, { parentId: child.id });
    await edit(m.actor, top.id, "second words zqxmoved");
    const { publishPage } = await import("@/modules/pages/pages");
    await publishPage(db(), m.actor, { pageId: top.id, note: null, key: key() });
    await upload(testDisk(), m.actor, child.id, "file body");
    await addPageComment(db(), w.memberA, { pageId: top.id, body: words("A comment"), key: key() });
    await addLabels(db(), m.actor, { pageId: top.id, names: ["kept-label"] });

    const { path } = await move(m.actor, top.id, w.spaceB.id);
    expect(path.startsWith(`/spaces/${w.spaceB.id}/pages/`)).toBe(true);

    for (const page of [top, child, grandchild]) expect((await pageRow(page.id)).spaceId).toBe(w.spaceB.id);
    expect((await pageRow(child.id)).parentId).toBe(top.id);
    expect(await db().select().from(pageVersions).where(eq(pageVersions.pageId, top.id))).toHaveLength(2);
    expect(await db().select().from(files).where(eq(files.pageId, child.id))).toHaveLength(1);
    expect(await db().select().from(pageLabels).where(eq(pageLabels.pageId, top.id))).toHaveLength(1);
    expect((await getTree(db(), w.memberB, w.spaceB.id)).map(({ id }) => id)).toContain(top.id);
    expect((await getTree(db(), w.memberA, w.spaceA.id)).map(({ id }) => id)).not.toContain(top.id);
    // Found by search in its new space, by the new SBU's member, and no longer by the old one's.
    expect((await search(db(), w.memberB, { query: "zqxmoved" })).results.map(({ pageId }) => pageId)).toContain(top.id);
    expect((await search(db(), w.memberA, { query: "zqxmoved" })).results).toEqual([]);
    // The old address redirects for those who can view it.
    expect(await getPage(db(), w.memberB, { spaceId: w.spaceA.id, slug: top.slug })).toEqual({ redirectTo: path });
    expect(await codeOf(getPage(db(), w.memberA, { spaceId: w.spaceA.id, slug: top.slug }))).toBe("not_found");

    const moved = await db().select({ details: auditEvents.details, sbuId: auditEvents.sbuId }).from(auditEvents).where(and(eq(auditEvents.targetId, child.id), eq(auditEvents.event, "pages.moved")));
    expect(moved).toEqual([{ details: { fromParentId: top.id, toParentId: top.id, fromSpaceId: w.spaceA.id, toSpaceId: w.spaceB.id }, sbuId: w.sbuB.id }]);
  });

  it("needs delete in the source and create permission in the target", async () => {
    const page = await makePage(m.actor, w.spaceA.id);
    // Members of A can edit but not delete.
    expect(await codeOf(move(w.memberA, page.id, w.spaceB.id))).toBe("forbidden");
    const onlyView = await createUser();
    await grant(w.spaceA.id, { type: "user", id: onlyView.id }, "space.edit", "space.delete");
    await grant(w.spaceB.id, { type: "user", id: onlyView.id }, "space.view");
    expect(await codeOf(move(await actorFor(onlyView), page.id, w.spaceB.id))).toBe("forbidden");
    const outside = await createUser();
    await grant(w.spaceA.id, { type: "user", id: outside.id }, "space.edit", "space.delete");
    // A space they can't view is not found, as a missing one is.
    expect(await codeOf(move(await actorFor(outside), page.id, w.spaceB.id))).toBe("not_found");
    expect(await codeOf(move(await actorFor(outside), page.id, randomUUID()))).toBe("not_found");
    // Within its own space, the tree's own move is used.
    expect(await codeOf(move(m.actor, page.id, w.spaceA.id))).toBe("validation_failed");
    // Organization admins get nothing from their role.
    expect(await codeOf(move(w.orgAdmin, page.id, w.spaceB.id))).toBe("not_found");
    expect((await pageRow(page.id)).spaceId).toBe(w.spaceA.id);
  });

  it("puts the page under a parent the mover can edit in the target", async () => {
    const parent = await makePage(w.adminB, w.spaceB.id);
    const page = await makePage(m.actor, w.spaceA.id);
    await move(m.actor, page.id, w.spaceB.id, { parentId: parent.id });
    expect((await pageRow(page.id)).parentId).toBe(parent.id);
    const other = await makePage(m.actor, w.spaceA.id);
    // A parent in another space can't be used.
    const elsewhere = await makePage(m.actor, w.spaceA.id);
    expect(await codeOf(move(m.actor, other.id, w.spaceB.id, { parentId: elsewhere.id }))).toBe("not_found");
  });

  it("is refused if a page below is hidden from the mover or can't be edited (C4)", async () => {
    const top = await makePage(m.actor, w.spaceA.id);
    const hidden = await makePage(w.adminA, w.spaceA.id, { parentId: top.id });
    await restrict(hidden, "view", [{ userId: w.people.adminA.id }]);
    const error = await move(m.actor, top.id, w.spaceB.id).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(MoveBlockedError);
    expect(await previewMoveToSpace(db(), m.actor, { pageId: top.id, spaceId: w.spaceB.id })).toEqual({ pages: 0, blocked: true, clashes: [] });

    const second = await makePage(m.actor, w.spaceA.id);
    const locked = await makePage(w.adminA, w.spaceA.id, { parentId: second.id });
    await restrict(locked, "edit", [{ userId: w.people.adminA.id }]);
    expect(await move(m.actor, second.id, w.spaceB.id).catch((caught: unknown) => caught)).toBeInstanceOf(MoveBlockedError);
    expect((await pageRow(hidden.id)).spaceId).toBe(w.spaceA.id);
    expect((await pageRow(locked.id)).spaceId).toBe(w.spaceA.id);
  });

  it("keeps restrictions, including those inherited from ancestors left behind (D9)", async () => {
    const parent = await makePage(m.actor, w.spaceA.id);
    await restrict(parent, "view", [{ userId: m.person.id }, { userId: w.people.adminA.id }]);
    const page = await makePage(m.actor, w.spaceA.id, { parentId: parent.id });
    await move(m.actor, page.id, w.spaceB.id);
    // Member B could view anything in space B, but the restriction came along.
    expect(await codeOf(getPage(db(), w.memberB, { spaceId: w.spaceB.id, slug: page.slug }))).toBe("not_found");
    expect(await codeOf(getPage(db(), m.actor, { spaceId: w.spaceB.id, slug: page.slug }))).toBe("allowed");

    // The receiving space's admins can remove it, audited (10.6).
    const { pageRestrictions } = await import("@/db/schema");
    const [kept] = await db().select().from(pageRestrictions).where(eq(pageRestrictions.pageId, page.id));
    expect(kept.source).toBe("kept");
    await removeRestriction(db(), w.adminB, { restrictionId: kept.id, emailEnabled: false });
    expect(await codeOf(getPage(db(), w.memberB, { spaceId: w.spaceB.id, slug: page.slug }))).toBe("allowed");
  });

  it("asks for new titles where they are used in the target (D10)", async () => {
    const title = `Shared ${randomUUID()}`;
    await makePage(w.adminB, w.spaceB.id, { title });
    const top = await makePage(m.actor, w.spaceA.id, { title });
    const child = await makePage(m.actor, w.spaceA.id, { parentId: top.id });

    expect(await previewMoveToSpace(db(), m.actor, { pageId: top.id, spaceId: w.spaceB.id })).toEqual({
      pages: 2,
      blocked: false,
      clashes: [{ id: top.id, title }],
    });
    const error = await move(m.actor, top.id, w.spaceB.id).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(TitleClashError);
    expect((error as TitleClashError).clashes).toEqual([{ id: top.id, title }]);
    expect((await pageRow(top.id)).spaceId).toBe(w.spaceA.id);

    await move(m.actor, top.id, w.spaceB.id, { titles: { [top.id]: `${title} from A` } });
    const moved = await pageRow(top.id);
    expect(moved.title).toBe(`${title} from A`);
    expect((await pageRow(child.id)).spaceId).toBe(w.spaceB.id);
    const { draftRow } = await import("../../helpers/pages");
    expect((await draftRow(top.id)).title).toBe(`${title} from A`);
  });

  it("leaves trashed pages below it in the source space's trash (D8)", async () => {
    const top = await makePage(m.actor, w.spaceA.id);
    const trashed = await makePage(m.actor, w.spaceA.id, { parentId: top.id });
    await trashPage(db(), m.actor, { pageId: trashed.id, expectedVersion: (await pageRow(trashed.id)).version });
    await move(m.actor, top.id, w.spaceB.id);
    const row = await pageRow(trashed.id);
    expect([row.spaceId, row.parentId]).toEqual([w.spaceA.id, null]);
    expect((await listTrash(db(), w.adminA, w.spaceA.id)).map(({ id }) => id)).toContain(trashed.id);
    await restorePage(db(), w.adminA, { spaceId: w.spaceA.id, pageId: trashed.id });
    expect((await pageRow(trashed.id)).parentId).toBeNull();
  });

  it("gives the page to the mover if its owner can't edit it there (D12)", async () => {
    const page = await makePage(w.memberA, w.spaceA.id);
    const kept = await makePage(w.memberA, w.spaceA.id);
    await grant(w.spaceB.id, { type: "user", id: w.people.memberA.id }, "space.edit");
    // Member A can edit in B now, so stays owner of this one.
    await move(m.actor, kept.id, w.spaceB.id);
    expect((await pageRow(kept.id)).ownerUserId).toBe(w.people.memberA.id);
    await db().delete(spaceGrants).where(and(eq(spaceGrants.spaceId, w.spaceB.id), eq(spaceGrants.userId, w.people.memberA.id)));
    await move(m.actor, page.id, w.spaceB.id);
    expect((await pageRow(page.id)).ownerUserId).toBe(m.person.id);
    expect(await auditOf(page.id)).toContain("pages.owner-changed");
  });

  it("disconnects editors who lose access (D13)", async () => {
    const page = await makePage(m.actor, w.spaceA.id);
    await requireLiveAccess(db(), w.memberA, { pageId: page.id, generation: 1 });
    await move(m.actor, page.id, w.spaceB.id);
    expect(await codeOf(requireLiveAccess(db(), w.memberA, { pageId: page.id, generation: 1 }))).toBe("not_found");
    await requireLiveAccess(db(), w.memberB, { pageId: page.id, generation: 1 });
  });

  it("refuses archived spaces at either end", async () => {
    const page = await makePage(m.actor, w.spaceA.id);
    await archiveSpace(db(), w.adminB, { spaceId: w.spaceB.id, expectedVersion: (await spaceRow(w.spaceB.id)).version });
    expect(await codeOf(move(m.actor, page.id, w.spaceB.id))).toBe("forbidden");
    await reactivateSpace(db(), w.adminB, { spaceId: w.spaceB.id, expectedVersion: (await spaceRow(w.spaceB.id)).version });
    await archiveSpace(db(), w.adminA, { spaceId: w.spaceA.id, expectedVersion: (await spaceRow(w.spaceA.id)).version });
    expect(await codeOf(move(m.actor, page.id, w.spaceB.id))).toBe("forbidden");
  });

  it("is done once per key", async () => {
    const page = await makePage(m.actor, w.spaceA.id);
    const once = key();
    const first = await move(m.actor, page.id, w.spaceB.id, { key: once });
    expect(await move(m.actor, page.id, w.spaceB.id, { key: once })).toEqual(first);
    expect((await auditOf(page.id)).filter((event) => event === "pages.moved")).toHaveLength(1);
  });

  it("lists target spaces where the actor can make pages", async () => {
    const listed = (await listPlacementSpaces(db(), m.actor)).map(({ id }) => id);
    expect(listed).toEqual(expect.arrayContaining([w.spaceA.id, w.spaceB.id]));
    expect((await listPlacementSpaces(db(), w.orgAdmin)).map(({ id }) => id)).not.toContain(w.spaceA.id);
  });
});

describe("copying a page to another space (D15)", () => {
  it("keeps its title where free, its restrictions and files, unpublished", async () => {
    const w = await world();
    const m = await mover(w.spaceA.id, w.spaceB.id);
    const page = await makePage(m.actor, w.spaceA.id, { title: `Original ${randomUUID()}` });
    await restrict(page, "view", [{ userId: m.person.id }]);
    await upload(testDisk(), m.actor, page.id, "body");

    const { id } = await copyPage(db(), m.actor, { pageId: page.id, spaceId: w.spaceB.id, parentId: null, withChildren: false, key: key() });
    const copy = await pageRow(id);
    expect([copy.spaceId, copy.title, copy.currentVersion, copy.copiedFromPageId]).toEqual([w.spaceB.id, page.title, null, page.id]);
    // Files in the page's list aren't in its content, so a copy doesn't take them (Phase 7).
    expect(await db().select().from(files).where(eq(files.pageId, id))).toHaveLength(0);
    const second = await copyPage(db(), m.actor, { pageId: page.id, spaceId: w.spaceB.id, parentId: null, withChildren: false, key: key() });
    expect((await pageRow(second.id)).title).toBe(`Copy of ${page.title}`.slice(0, 68));
    // Not without create permission there.
    expect(await codeOf(copyPage(db(), w.memberA, { pageId: page.id, spaceId: w.spaceB.id, parentId: null, withChildren: false, key: key() }))).toBe("not_found");
  });
});

describe("archiving a space (1.5, D1, D2)", () => {
  it("is for the owning SBU's admins, makes it read only and can be undone", async () => {
    const w = await world();
    const spaceAdmin = await createUser();
    await grant(w.spaceA.id, { type: "user", id: spaceAdmin.id }, "space.administer");
    const version = async () => (await spaceRow(w.spaceA.id)).version;
    expect(await codeOf(archiveSpace(db(), await actorFor(spaceAdmin), { spaceId: w.spaceA.id, expectedVersion: await version() }))).toBe("forbidden");
    expect(await codeOf(archiveSpace(db(), w.adminB, { spaceId: w.spaceA.id, expectedVersion: await version() }))).toBe("not_found");
    expect(await codeOf(archiveSpace(db(), w.orgAdmin, { spaceId: w.spaceA.id, expectedVersion: await version() }))).toBe("not_found");

    await requestSpaceMove(db(), w.adminA, { spaceId: w.spaceA.id, toSbuId: w.sbuB.id, name: "Moving" });
    await archiveSpace(db(), w.adminA, { spaceId: w.spaceA.id, expectedVersion: await version() });
    const archived = await spaceRow(w.spaceA.id);
    expect([archived.status, archived.archivedByUserId]).toEqual(["archived", w.people.adminA.id]);
    expect((await getSpace(db(), w.memberA, w.spaceA.id)).permissions.sort()).toEqual(["space.view"]);
    // Its open move ended (D2).
    const [request] = await db().select().from(spaceRequests).where(eq(spaceRequests.spaceId, w.spaceA.id));
    expect(request.status).toBe("cancelled");

    await reactivateSpace(db(), w.adminA, { spaceId: w.spaceA.id, expectedVersion: await version() });
    expect((await spaceRow(w.spaceA.id)).archivedAt).toBeNull();
    expect(await auditOf(w.spaceA.id)).toEqual(expect.arrayContaining(["spaces.archived", "spaces.move-cancelled", "spaces.reactivated"]));
  });
});

describe("moving a space to another SBU (1.6, D16 to D19)", () => {
  it("needs the source to ask, the target to approve and an organization admin to carry it out", async () => {
    const w = await world();
    const userGrant = await createUser();
    const groupA = await createGroupRow(w.sbuA.id, [w.people.memberA]);
    const orgGroup = await createGroupRow(null, []);
    await grant(w.spaceA.id, { type: "user", id: userGrant.id }, "space.view");
    await grant(w.spaceA.id, { type: "group", id: groupA.id }, "space.view", "space.delete");
    await grant(w.spaceA.id, { type: "group", id: orgGroup.id }, "space.view");
    const page = await makePage(w.memberA, w.spaceA.id);

    expect(await codeOf(requestSpaceMove(db(), w.memberA, { spaceId: w.spaceA.id, toSbuId: w.sbuB.id, name: "Moved" }))).toBe("forbidden");
    expect(await codeOf(requestSpaceMove(db(), w.adminA, { spaceId: w.spaceA.id, toSbuId: w.sbuA.id, name: "Moved" }))).toBe("validation_failed");
    const requestId = await requestSpaceMove(db(), w.adminA, { spaceId: w.spaceA.id, toSbuId: w.sbuB.id, name: "Moved" });
    expect(await codeOf(requestSpaceMove(db(), w.adminA, { spaceId: w.spaceA.id, toSbuId: w.sbuB.id, name: "Again" }))).toBe("conflict");

    // Not yet approved by B.
    expect(await codeOf(carryOutSpaceMove(db(), w.orgAdmin, { requestId }))).toBe("conflict");
    expect(await codeOf(approveSpaceMove(db(), w.adminA, { requestId }))).toBe("forbidden");
    expect(await codeOf(approveSpaceMove(db(), w.memberB, { requestId }))).toBe("not_found");
    expect(await countWaitingRequests(db(), w.adminB)).toBeGreaterThan(0);
    const stepsOf = async (actor: Actor) => (await listSpaceRequests(db(), actor)).find(({ id }) => id === requestId)?.steps;
    expect(await stepsOf(w.adminB)).toEqual(["approve", "decline"]);
    expect(await stepsOf(w.adminA)).toEqual(["cancel"]);
    await approveSpaceMove(db(), w.adminB, { requestId, name: `Moved ${randomUUID()}` });
    // Only an organization admin is offered carrying it out.
    expect(await stepsOf(w.adminB)).toEqual(["decline"]);
    // Only an organization admin carries it out.
    expect(await codeOf(carryOutSpaceMove(db(), w.adminB, { requestId }))).toBe("forbidden");
    expect((await listSpaceRequests(db(), w.orgAdmin)).find(({ id }) => id === requestId)).toMatchObject({ pages: 1, steps: ["decline", "carry-out"] });
    await carryOutSpaceMove(db(), w.orgAdmin, { requestId });

    const moved = await spaceRow(w.spaceA.id);
    expect(moved.sbuId).toBe(w.sbuB.id);
    const grants = await grantsOf(w.spaceA.id);
    // The old SBU and its group lose access. People, organization groups and the new SBU have it.
    expect(grants.some((row) => row.sbuId === w.sbuA.id || row.groupId === groupA.id)).toBe(false);
    expect(grants.filter((row) => row.sbuId === w.sbuB.id).map((row) => row.permission).sort()).toEqual(["space.comment", "space.edit", "space.view"]);
    expect(grants.some((row) => row.userId === userGrant.id)).toBe(true);
    expect(grants.some((row) => row.groupId === orgGroup.id)).toBe(true);
    expect(await codeOf(getPage(db(), w.memberA, { spaceId: w.spaceA.id, slug: page.slug }))).toBe("not_found");
    expect(await codeOf(getPage(db(), w.memberB, { spaceId: w.spaceA.id, slug: page.slug }))).toBe("allowed");
    // The organization admin gained nothing.
    expect(await codeOf(getSpace(db(), w.orgAdmin, w.spaceA.id))).toBe("not_found");
    expect(await auditOf(w.spaceA.id)).toEqual(expect.arrayContaining(["spaces.move-requested", "spaces.move-approved", "spaces.moved"]));
    const [audited] = await db().select().from(auditEvents).where(and(eq(auditEvents.targetId, w.spaceA.id), eq(auditEvents.event, "spaces.moved")));
    expect(JSON.stringify(audited.details)).not.toContain("Moved");
  });

  it("is refused while the name is used in the target, and can be declined or cancelled", async () => {
    const w = await world();
    const taken = (await spaceRow(w.spaceB.id)).name!;
    const requestId = await requestSpaceMove(db(), w.adminA, { spaceId: w.spaceA.id, toSbuId: w.sbuB.id, name: taken });
    await approveSpaceMove(db(), w.adminB, { requestId });
    expect(await codeOf(carryOutSpaceMove(db(), w.orgAdmin, { requestId }))).toBe("conflict");
    await carryOutSpaceMove(db(), w.orgAdmin, { requestId, name: `Free ${randomUUID()}` });

    const back = await requestSpaceMove(db(), w.adminB, { spaceId: w.spaceA.id, toSbuId: w.sbuA.id, name: "Back" });
    await declineSpaceRequest(db(), w.adminA, back);
    expect(await codeOf(declineSpaceRequest(db(), w.adminA, back))).toBe("conflict");
    const again = await requestSpaceMove(db(), w.adminB, { spaceId: w.spaceA.id, toSbuId: w.sbuA.id, name: "Back" });
    expect(await codeOf(cancelSpaceRequest(db(), w.adminA, again))).toBe("forbidden");
    await cancelSpaceRequest(db(), w.adminB, again);
    expect((await spaceRow(w.spaceA.id)).sbuId).toBe(w.sbuB.id);
  });

  it("can't move a personal space, or one archived after approval", async () => {
    const w = await world();
    const personal = await createPersonalSpaceRow(w.people.adminA);
    expect(await codeOf(requestSpaceMove(db(), w.adminA, { spaceId: personal.id, toSbuId: w.sbuB.id, name: "Mine" }))).toBe("forbidden");
    const requestId = await requestSpaceMove(db(), w.adminA, { spaceId: w.spaceA.id, toSbuId: w.sbuB.id, name: `N ${randomUUID()}` });
    await approveSpaceMove(db(), w.adminB, { requestId });
    // Archiving cancels it.
    await archiveSpace(db(), w.adminA, { spaceId: w.spaceA.id, expectedVersion: (await spaceRow(w.spaceA.id)).version });
    expect(await codeOf(carryOutSpaceMove(db(), w.orgAdmin, { requestId }))).toBe("conflict");
    expect((await spaceRow(w.spaceA.id)).sbuId).toBe(w.sbuA.id);
  });

  it("is approved at once by someone who administers both SBUs", async () => {
    const w = await world();
    const both = await createUser();
    const sbuC = await createSbuRow([], [both]);
    const { sbuMemberships } = await import("@/db/schema");
    await db().insert(sbuMemberships).values({ organizationId: both.organizationId, sbuId: w.sbuA.id, userId: both.id, role: "admin" });
    const requestId = await requestSpaceMove(db(), await actorFor(both), { spaceId: w.spaceA.id, toSbuId: sbuC.id, name: `C ${randomUUID()}` });
    const [request] = await db().select().from(spaceRequests).where(eq(spaceRequests.id, requestId));
    expect([request.status, request.approvedByUserId]).toEqual(["waiting-organization", both.id]);
  });
});

describe("copying a space (1.10, D21 to D24)", () => {
  it("copies what the asker can view, once the target SBU accepts", async () => {
    const w = await world();
    const exporter = await createUser({ name: "Exporter" });
    await grant(w.spaceA.id, { type: "user", id: exporter.id }, "space.export", "space.edit");
    const asker = await actorFor(exporter);
    const top = await makePage(asker, w.spaceA.id, { title: `Top ${randomUUID()}` });
    const child = await makePage(asker, w.spaceA.id, { parentId: top.id, title: `Child ${randomUUID()}` });
    const draftOnly = await makePage(asker, w.spaceA.id, { published: false });
    const restricted = await makePage(asker, w.spaceA.id);
    await restrict(restricted, "view", [{ userId: exporter.id }]);
    const hidden = await makePage(w.adminA, w.spaceA.id, { title: "zqxhiddenpage" });
    await restrict(hidden, "view", [{ userId: w.people.adminA.id }]);
    const underHidden = await makePage(w.adminA, w.spaceA.id, { parentId: hidden.id });
    await upload(testDisk(), asker, child.id, "copied file");
    await addLabels(db(), asker, { pageId: top.id, names: ["copied"] });
    await db().insert(templates).values({ organizationId: exporter.organizationId, scope: "space", spaceId: w.spaceA.id, name: "Space template", content: { type: "doc", content: [] }, schemaVersion: SCHEMA_VERSION, createdByUserId: exporter.id, updatedByUserId: exporter.id });

    // Only with export permission.
    expect(await codeOf(requestSpaceCopy(db(), w.memberA, { spaceId: w.spaceA.id, toSbuId: w.sbuB.id, name: "No", key: key() }))).toBe("forbidden");
    const name = `Copied ${randomUUID()}`;
    const { requestId, copySpaceId } = await requestSpaceCopy(db(), asker, { spaceId: w.spaceA.id, toSbuId: w.sbuB.id, name, key: key() });
    expect(copySpaceId).toBeUndefined();
    expect(await codeOf(acceptSpaceCopy(db(), w.memberB, { requestId, key: key() }))).toBe("not_found");
    expect(await codeOf(acceptSpaceCopy(db(), w.adminA, { requestId, key: key() }))).toBe("forbidden");
    expect((await listSpaceRequests(db(), w.adminB)).find(({ id }) => id === requestId)).toMatchObject({ pages: 4, steps: ["accept", "decline"] });

    const once = key();
    const accepted = await acceptSpaceCopy(db(), w.adminB, { requestId, key: once });
    // A repeat gets the same copy, and makes no second one.
    expect(await acceptSpaceCopy(db(), w.adminB, { requestId, key: once })).toEqual(accepted);
    expect(await codeOf(acceptSpaceCopy(db(), w.adminB, { requestId, key: key() }))).toBe("conflict");
    const copy = await spaceRow(accepted.copySpaceId);
    expect([copy.sbuId, copy.name, copy.status]).toEqual([w.sbuB.id, name, "active"]);
    const copied = await db().select().from(pages).where(eq(pages.spaceId, copy.id));
    expect(copied.map(({ copiedFromPageId }) => copiedFromPageId).sort()).toEqual([top.id, child.id, draftOnly.id, restricted.id].sort());
    expect(copied.some(({ title }) => title === "zqxhiddenpage")).toBe(false);
    expect(copied.some(({ copiedFromPageId }) => copiedFromPageId === underHidden.id)).toBe(false);
    const byOriginal = new Map(copied.map((page) => [page.copiedFromPageId, page]));
    expect(byOriginal.get(child.id)!.parentId).toBe(byOriginal.get(top.id)!.id);
    expect([byOriginal.get(top.id)!.title, byOriginal.get(top.id)!.currentVersion, byOriginal.get(top.id)!.ownerUserId]).toEqual([top.title, 1, exporter.id]);
    expect(byOriginal.get(draftOnly.id)!.currentVersion).toBeNull();
    const [version] = await db().select().from(pageVersions).where(eq(pageVersions.pageId, byOriginal.get(top.id)!.id));
    expect([version.note, version.publishedByUserId]).toEqual([COPY_NOTE, exporter.id]);
    expect(await db().select().from(pageLabels).where(eq(pageLabels.pageId, byOriginal.get(top.id)!.id))).toHaveLength(1);
    expect(await db().select().from(templates).where(eq(templates.spaceId, copy.id))).toHaveLength(1);
    // Restrictions came along: member B, who can edit there, sees the copies, drafts too, but not the restricted one (C5).
    const seen = (await getTree(db(), w.memberB, copy.id)).flatMap(function flat(node): string[] {
      return [node.id, ...node.children.flatMap(flat)];
    });
    expect(seen.sort()).toEqual([top.id, child.id, draftOnly.id].map((id) => byOriginal.get(id)!.id).sort());
    expect((await grantsOf(copy.id)).map((row) => row.permission).sort()).toEqual(["space.comment", "space.edit", "space.view"]);
    expect(await auditOf(copy.id)).toEqual(expect.arrayContaining(["spaces.created", "spaces.copied"]));
    // The source is unchanged.
    expect((await db().select().from(pages).where(and(eq(pages.spaceId, w.spaceA.id), isNull(pages.trashedAt)))).length).toBe(6);
  });

  it("is accepted at once for an admin of the target, works from an archived space, and is rechecked", async () => {
    const w = await world();
    await makePage(w.adminA, w.spaceA.id);
    await archiveSpace(db(), w.adminA, { spaceId: w.spaceA.id, expectedVersion: (await spaceRow(w.spaceA.id)).version });
    const own = await requestSpaceCopy(db(), w.adminA, { spaceId: w.spaceA.id, toSbuId: w.sbuA.id, name: `Revived ${randomUUID()}`, key: key() });
    expect(own.copySpaceId).toBeDefined();
    expect((await db().select().from(pages).where(eq(pages.spaceId, own.copySpaceId!))).length).toBe(1);

    const exporter = await createUser();
    await grant(w.spaceA.id, { type: "user", id: exporter.id }, "space.export");
    const { requestId } = await requestSpaceCopy(db(), await actorFor(exporter), { spaceId: w.spaceA.id, toSbuId: w.sbuB.id, name: "Later", key: key() });
    await db().delete(spaceGrants).where(eq(spaceGrants.userId, exporter.id));
    expect(await codeOf(acceptSpaceCopy(db(), w.adminB, { requestId, key: key() }))).toBe("conflict");
    await declineSpaceRequest(db(), w.adminB, requestId);
  });
});

describe("deleting a space (1.5, 1.11, D3 to D6)", () => {
  it("is for organization admins, archived spaces only, and removes everything", async () => {
    const w = await world();
    const page = await makePage(w.adminA, w.spaceA.id);
    const child = await makePage(w.adminA, w.spaceA.id, { parentId: page.id });
    await upload(testDisk(), w.adminA, page.id, "to be deleted");
    await addPageComment(db(), w.memberA, { pageId: page.id, body: words("Gone"), key: key() });
    await setFavorite(db(), w.memberA, { spaceId: w.spaceA.id, on: true });
    const outsider = await makePage(w.adminB, w.spaceB.id);
    const { id: copyId } = await copyPage(db(), w.adminA, { pageId: page.id, parentId: null, withChildren: false, key: key() });
    await db().update(pages).set({ copiedFromPageId: page.id }).where(eq(pages.id, outsider.id));
    const name = (await spaceRow(w.spaceA.id)).name!;

    expect(await codeOf(deleteSpace(db(), w.orgAdmin, { spaceId: w.spaceA.id, confirmName: name, expectedVersion: (await spaceRow(w.spaceA.id)).version }))).toBe("not_found");
    await archiveSpace(db(), w.adminA, { spaceId: w.spaceA.id, expectedVersion: (await spaceRow(w.spaceA.id)).version });
    const version = (await spaceRow(w.spaceA.id)).version;
    expect(await codeOf(deleteSpace(db(), w.adminA, { spaceId: w.spaceA.id, confirmName: name, expectedVersion: version }))).toBe("forbidden");
    expect(await codeOf(deleteSpace(db(), w.orgAdmin, { spaceId: w.spaceA.id, confirmName: "wrong", expectedVersion: version }))).toBe("validation_failed");
    const listed = (await listArchivedSpaces(db(), w.orgAdmin)).find(({ id }) => id === w.spaceA.id);
    expect(listed).toMatchObject({ name, pages: 3, files: 1, archivedBy: "Admin A" });
    expect(JSON.stringify(listed)).not.toContain(page.title);

    await deleteSpace(db(), w.orgAdmin, { spaceId: w.spaceA.id, confirmName: name.toUpperCase(), expectedVersion: version });
    // Gone for everyone at once.
    for (const actor of [w.adminA, w.memberA, w.orgAdmin]) {
      expect(await codeOf(getSpace(db(), actor, w.spaceA.id))).toBe("not_found");
      expect(await codeOf(getPage(db(), actor, { spaceId: w.spaceA.id, slug: page.slug }))).toBe("not_found");
    }
    expect((await listArchivedSpaces(db(), w.orgAdmin)).map(({ id }) => id)).not.toContain(w.spaceA.id);

    // Stopped partway, then carried on.
    await db().update(spaces).set({ deletionRequestedAt: new Date(0) }).where(eq(spaces.id, w.spaceA.id));
    expect(await purgeDeletingSpaces(db(), { batches: 1 })).toBe(1);
    while ((await spaceRow(w.spaceA.id)) !== undefined) await purgeDeletingSpaces(db(), { batches: 5 });
    expect(await db().select().from(pages).where(inArray(pages.id, [page.id, child.id, copyId]))).toEqual([]);
    expect(await db().select().from(pageVersions).where(eq(pageVersions.pageId, page.id))).toEqual([]);
    expect(await db().select().from(files).where(eq(files.pageId, page.id))).toEqual([]);
    expect(await db().select().from(favorites).where(eq(favorites.spaceId, w.spaceA.id))).toEqual([]);
    expect(await grantsOf(w.spaceA.id)).toEqual([]);
    expect((await pageRow(outsider.id)).copiedFromPageId).toBeNull();
    expect(await auditOf(w.spaceA.id)).toEqual(expect.arrayContaining(["spaces.deletion-started", "spaces.deleted"]));
    expect(await auditOf(page.id)).toContain("pages.purged");
    const [started] = await db().select().from(auditEvents).where(and(eq(auditEvents.targetId, w.spaceA.id), eq(auditEvents.event, "spaces.deletion-started")));
    expect(started.details).toEqual({ type: "sbu", pages: 3 });
  });

  it("can delete a leaver's personal space, and a returning person gets a new one (1.11, D6)", async () => {
    const w = await world();
    const leaver = await createUser({ name: "Leaver" });
    const personal = await createPersonalSpaceRow(leaver);
    const { deactivateUser, reactivateUser } = await import("@/modules/organization/users");
    await deactivateUser(db(), w.orgAdmin, leaver.id);
    const row = await spaceRow(personal.id);
    expect(row.status).toBe("archived");
    await deleteSpace(db(), w.orgAdmin, { spaceId: personal.id, confirmName: "Leaver (personal space)", expectedVersion: row.version });
    await reactivateUser(db(), w.orgAdmin, leaver.id);
    while ((await spaceRow(personal.id)) !== undefined) await purgeDeletingSpaces(db());
    const [fresh] = await db().select().from(spaces).where(eq(spaces.ownerUserId, leaver.id));
    expect(fresh.id).not.toBe(personal.id);
    expect(fresh.status).toBe("active");
    expect((await db().select().from(users).where(eq(users.id, leaver.id)))[0].status).toBe("active");
  });
});

it("never records space names, page titles or content in audit", async () => {
  const rows = await db().select({ details: auditEvents.details }).from(auditEvents).where(inArray(auditEvents.event, ["spaces.moved", "spaces.copied", "spaces.copy-requested", "spaces.move-requested", "spaces.deletion-started", "pages.moved"]));
  expect(rows.length).toBeGreaterThan(0);
  for (const { details } of rows) {
    for (const value of Object.values(details)) expect(typeof value === "string" ? /^[0-9a-f-]{36}$|^(sbu|personal)$/.test(value) : true).toBe(true);
  }
});
