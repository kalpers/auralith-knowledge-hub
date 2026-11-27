import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";

import { getDatabase } from "@/db";
import { auditEvents, outboxEvents, users } from "@/db/schema";
import { deactivateUser, anonymizeUser } from "@/modules/organization/users";
import {
  getProfile,
  openPhoto,
  removeMyPhoto,
  removeProfileItem,
  setMyPhoto,
  setMyTitle,
  titleInput,
} from "@/modules/organization/profiles";
import type { Actor } from "@/modules/permissions/authorize";

import { actorFor, auditOf, createUser, loadUser } from "../../helpers/accounts";
import { parts, readAll, testDisk } from "../../helpers/files";
import { makePage } from "../../helpers/pages";
import { createSbuRow, createSpaceRow, grant } from "../../helpers/spaces";

const db = () => getDatabase();
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const SVG = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';

type User = Awaited<ReturnType<typeof createUser>>;
let personUser: User;
let viewerUser: User;
let adminUser: User;
let person: Actor;
let viewer: Actor;
let admin: Actor;
let storage: ReturnType<typeof testDisk>;

beforeEach(async () => {
  await db().delete(outboxEvents);
  personUser = await createUser({ name: "Pia Person" });
  viewerUser = await createUser({ name: "Vic Viewer" });
  adminUser = await createUser({ name: "Ada Admin", admin: true });
  [person, viewer, admin] = await Promise.all([personUser, viewerUser, adminUser].map(actorFor));
  storage = testDisk();
});

const services = () => ({ storage, scanner: undefined });

describe("profiles (12.2)", () => {
  it("shows name, title and photo to anyone signed in, never the email", async () => {
    await setMyTitle(db(), person, titleInput.parse("  Head of   records "));
    await setMyPhoto(db(), services(), person, parts(PNG));
    const profile = await getProfile(db(), viewer, personUser.id);
    expect(profile).toMatchObject({ name: "Pia Person", anonymized: false, title: "Head of records", isMe: false });
    if (profile.anonymized) throw new Error("Anonymized");
    expect(profile.photo).toMatch(new RegExp(`^/api/people/${personUser.id}/photo\\?v=\\d+$`));
    expect(JSON.stringify(profile)).not.toContain(personUser.email);
    const photo = await openPhoto(db(), viewer, personUser.id);
    expect(photo.kind).toBe("image/png");
    expect(await readAll(await storage.read(photo.key))).toEqual(PNG);
    expect(await auditOf(personUser.id)).toEqual(expect.arrayContaining(["users.title-changed", "users.photo-changed"]));
    const details = await db().select({ details: auditEvents.details }).from(auditEvents).where(eq(auditEvents.targetId, personUser.id));
    expect(JSON.stringify(details)).not.toContain("records");
  });

  it("refuses SVG, text and large files, and lets go of a replaced photo", async () => {
    for (const body of [SVG, "plain text"]) {
      await expect(setMyPhoto(db(), services(), person, parts(body))).rejects.toMatchObject({ code: "validation_failed" });
    }
    await expect(setMyPhoto(db(), services(), person, parts(PNG, Buffer.alloc(2 * 1024 * 1024)))).rejects.toMatchObject({ code: "too_large" });
    await setMyPhoto(db(), services(), person, parts(PNG));
    const first = (await loadUser(personUser.id)).photoKey!;
    await setMyPhoto(db(), services(), person, parts(PNG));
    const released = await db().select({ payload: outboxEvents.payload }).from(outboxEvents).where(eq(outboxEvents.event, "files.object-released"));
    expect(released.map(({ payload }) => payload)).toEqual([{ key: first }]);
    await removeMyPhoto(db(), person);
    await expect(openPhoto(db(), viewer, personUser.id)).rejects.toMatchObject({ code: "not_found" });
  });

  it("refuses titles over 100 characters", () => {
    expect(titleInput.safeParse("x".repeat(101)).success).toBe(false);
    expect(titleInput.parse("   ")).toBeNull();
  });

  it("lists SBUs only where the viewer may see members, or the person's own (C4)", async () => {
    const shared = await createSbuRow([personUser], [viewerUser]);
    const otherSbu = await createSbuRow([personUser]);
    const byViewer = await getProfile(db(), viewer, personUser.id);
    const bySelf = await getProfile(db(), person, personUser.id);
    const byAdmin = await getProfile(db(), admin, personUser.id);
    if (byViewer.anonymized || bySelf.anonymized || byAdmin.anonymized) throw new Error("Anonymized");
    expect(byViewer.sbus.map(({ id }) => id)).toEqual([shared.id]);
    expect(bySelf.sbus.map(({ id }) => id).sort()).toEqual([shared.id, otherSbu.id].sort());
    // Organization admins may see every SBU's members.
    expect(byAdmin.sbus.map(({ id }) => id).sort()).toEqual([shared.id, otherSbu.id].sort());
  });

  it("lists recent work the viewer can view", async () => {
    const spaceId = (await createSpaceRow((await createSbuRow()).id)).id;
    await grant(spaceId, { type: "user", id: personUser.id }, "space.edit");
    const page = await makePage(person, spaceId);
    const hiddenProfile = await getProfile(db(), viewer, personUser.id);
    if (hiddenProfile.anonymized) throw new Error("Anonymized");
    expect(hiddenProfile.recentWork).toEqual([]);
    await grant(spaceId, { type: "user", id: viewerUser.id }, "space.view");
    const profile = await getProfile(db(), viewer, personUser.id);
    if (profile.anonymized) throw new Error("Anonymized");
    expect(profile.recentWork.map(({ id }) => id)).toEqual([page.id]);
  });

  it("admins remove a title or photo, audited, and anonymizing removes both (D16)", async () => {
    await setMyTitle(db(), person, "Rude words");
    await setMyPhoto(db(), services(), person, parts(PNG));
    await expect(removeProfileItem(db(), viewer, { userId: personUser.id, item: "title" })).rejects.toMatchObject({ code: "forbidden" });
    await removeProfileItem(db(), admin, { userId: personUser.id, item: "title" });
    await removeProfileItem(db(), admin, { userId: personUser.id, item: "photo" });
    expect(await loadUser(personUser.id)).toMatchObject({ title: null, photoKey: null });
    expect(await auditOf(personUser.id)).toEqual(expect.arrayContaining(["users.title-removed", "users.photo-removed"]));

    await setMyTitle(db(), person, "Again");
    await setMyPhoto(db(), services(), person, parts(PNG));
    await deactivateUser(db(), admin, personUser.id);
    const deactivated = await getProfile(db(), viewer, personUser.id);
    expect(deactivated).toMatchObject({ deactivated: true });
    await anonymizeUser(db(), admin, personUser.id);
    expect(await loadUser(personUser.id)).toMatchObject({ title: null, photoKey: null, photoKind: null });
    expect(await getProfile(db(), viewer, personUser.id)).toEqual({ id: personUser.id, name: "Former user", anonymized: true });
    await expect(openPhoto(db(), viewer, personUser.id)).rejects.toMatchObject({ code: "not_found" });
    expect((await db().select().from(users).where(eq(users.id, personUser.id)))[0].email).toBeNull();
  });
});
