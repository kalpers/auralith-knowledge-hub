import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { getDatabase } from "../../../src/db";
import { pageRestrictionMembers, pageRestrictions, users } from "../../../src/db/schema";
import { AppError } from "../../../src/infrastructure/errors/app-error";
import { withTransaction } from "../../../src/infrastructure/transactions/with-transaction";
import { requireUser, type Actor } from "../../../src/modules/permissions/authorize";
import { requirePagePermission } from "../../../src/modules/permissions/page-access";
import { ReadChecks } from "../../../src/modules/permissions/read-checks";
import { actorFor, createUser } from "../../helpers/accounts";
import { makePage, restrict } from "../../helpers/pages";
import { createSbuRow, createSpaceRow, grant } from "../../helpers/spaces";

/**
 * A signed-in screen's actor makes its read-only checks once per request (Phase 18 A1). Locked
 * checks, other people and failures are never served from it.
 */
async function setup() {
  const [owner, other] = [await createUser({ name: "Owner" }), await createUser({ name: "Other" })];
  const sbu = await createSbuRow([owner, other]);
  const space = await createSpaceRow(sbu.id);
  await grant(space.id, { type: "sbu", id: sbu.id }, "space.view", "space.edit");
  const ownerActor = await actorFor(owner);
  const page = await makePage(ownerActor, space.id);
  return { owner, other, page, ownerActor, otherActor: await actorFor(other) };
}

const screenActor = (actor: Actor): Actor => ({ ...actor, readChecks: new ReadChecks() });
const check = (actor: Actor, pageId: string, lock?: "page") =>
  withTransaction(getDatabase(), (tx) => requirePagePermission(tx, actor, pageId, "page.view", { lock }));
const deactivate = (id: string) => getDatabase().update(users).set({ status: "deactivated" }).where(eq(users.id, id));

describe("read checks for one screen's request", () => {
  it("reuse an unlocked check of the person, and never a locked one", async () => {
    const { owner, ownerActor } = await setup();
    const actor = screenActor(ownerActor);
    await withTransaction(getDatabase(), (tx) => requireUser(tx, actor));
    await deactivate(owner.id);
    // Later in the same request, the earlier answer stands.
    await expect(withTransaction(getDatabase(), (tx) => requireUser(tx, actor))).resolves.toMatchObject({ id: owner.id });
    // A lock always checks again, as does any actor without the store.
    await expect(withTransaction(getDatabase(), (tx) => requireUser(tx, actor, { lock: true }))).rejects.toMatchObject({ code: "unauthenticated" });
    await expect(withTransaction(getDatabase(), (tx) => requireUser(tx, ownerActor))).rejects.toMatchObject({ code: "unauthenticated" });
  });

  it("reuse an unlocked page check, and check again with a lock", async () => {
    const { page, other, otherActor } = await setup();
    const actor = screenActor(otherActor);
    await check(actor, page.id);
    await restrict(page, "view", [{ userId: page.ownerUserId }]);
    await expect(check(actor, page.id)).resolves.toMatchObject({ page: { id: page.id } });
    await expect(check(actor, page.id, "page")).rejects.toMatchObject({ code: "not_found" });
    await expect(check(otherActor, page.id)).rejects.toMatchObject({ code: "not_found" });
    expect(other.id).toBe(actor.userId);
  });

  it("never give one person's answer to an actor copied for another", async () => {
    const { page, other, ownerActor } = await setup();
    await restrict(page, "view", [{ userId: page.ownerUserId }]);
    const actor = screenActor(ownerActor);
    await check(actor, page.id);
    await withTransaction(getDatabase(), (tx) => requireUser(tx, actor));
    // As copy-space does for the person who asked. Checked afresh, so it is refused rather than
    // given the owner's answer (here for the session, which isn't the other person's).
    const copied: Actor = { ...actor, userId: other.id };
    await expect(check(copied, page.id)).rejects.toBeInstanceOf(AppError);
    await expect(withTransaction(getDatabase(), (tx) => requireUser(tx, copied))).rejects.toMatchObject({ code: "unauthenticated" });
  });

  it("keep a page hidden for the rest of the request once it was found hidden", async () => {
    const { page, otherActor } = await setup();
    const actor = screenActor(otherActor);
    const restriction = await restrict(page, "view", [{ userId: page.ownerUserId }]);
    await expect(check(actor, page.id)).rejects.toMatchObject({ code: "not_found" });
    await getDatabase().delete(pageRestrictionMembers).where(eq(pageRestrictionMembers.restrictionId, restriction.id));
    await getDatabase().delete(pageRestrictions).where(eq(pageRestrictions.id, restriction.id));
    // The same screen never shows it after hiding it; the next request does.
    await expect(check(actor, page.id)).rejects.toMatchObject({ code: "not_found" });
    await expect(check(screenActor(otherActor), page.id)).resolves.toMatchObject({ page: { id: page.id } });
  });
});
