import { eq } from "drizzle-orm";
import { expect, it } from "vitest";

import { getDatabase } from "@/db";
import { users } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import { getMyAppearance, setMyAppearance, type Appearance } from "@/modules/auth/account";

import { actorFor, auditOf, createUser, loadUser } from "../../helpers/accounts";

const db = () => getDatabase();

it("is the device's choice until a person picks, and changes only their own account (Phase 16, D2, D17)", async () => {
  const [ann, bob] = [await createUser(), await createUser()];
  const annActor = await actorFor(ann);
  expect(await getMyAppearance(db(), annActor)).toBe("system");

  await setMyAppearance(db(), annActor, "dark");
  expect(await getMyAppearance(db(), annActor)).toBe("dark");
  expect((await loadUser(ann.id)).appearance).toBe("dark");
  expect((await loadUser(bob.id)).appearance).toBe("system");
  expect(await getMyAppearance(db(), await actorFor(bob))).toBe("system");
});

it("is a display choice: not audited, and not a change that conflicts with an admin's", async () => {
  const person = await createUser();
  const before = await loadUser(person.id);
  await setMyAppearance(db(), await actorFor(person), "light");
  const after = await loadUser(person.id);
  expect(after.version).toBe(before.version);
  expect(await auditOf(person.id)).toEqual([]);
});

it("refuses anything but the three choices, and anyone not signed in", async () => {
  const person = await createUser();
  const actor = await actorFor(person);
  await expect(setMyAppearance(db(), actor, "blue" as Appearance)).rejects.toMatchObject({ code: "validation_failed" });
  await expect(setMyAppearance(db(), null, "dark")).rejects.toBeInstanceOf(AppError);
  expect(await getMyAppearance(db(), null)).toBe("system");
});

it("shows a deactivated person's choice as the device's", async () => {
  const person = await createUser({ status: "deactivated" });
  await db().update(users).set({ appearance: "dark" }).where(eq(users.id, person.id));
  expect(await getMyAppearance(db(), { userId: person.id, organizationId: person.organizationId, sessionId: "x", requestId: "x" } as never)).toBe("system");
});
