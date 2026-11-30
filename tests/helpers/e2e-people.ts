import { eq } from "drizzle-orm";

import { loadLocalEnv, switchToTestDatabase } from "../../src/config/tooling-env";
import { closeDatabase, getDatabase } from "../../src/db";
import { sbuMemberships, sbus, spaces, users } from "../../src/db/schema";
import type { GrantablePermission } from "../../src/modules/permissions/space-permissions";
import { createSpace, setSpaceAccess } from "../../src/modules/spaces/spaces";
import { actorFor, createUser } from "./accounts";
import { getTestOrganizationId } from "./organization";

/**
 * Sets up a browser test's people without going through invitations, which other tests cover
 * (Phase 18 D17): SBUs, people with the test password and their memberships, and a space made by
 * its SBU's admin with access for other SBUs. Takes JSON, prints the space's ID. Test database only.
 *
 *   { "sbus": ["Authors"], "people": [{ "name", "email", "sbu", "admin"? }],
 *     "space": { "name", "sbu", "grants": [{ "sbu", "permissions": ["space.comment"] }] } }
 */
type Setup = {
  sbus: string[];
  people: { name: string; email: string; sbu: string; admin?: boolean }[];
  space?: { name: string; sbu: string; grants: { sbu: string; permissions: GrantablePermission[] }[] };
};

async function main() {
  loadLocalEnv();
  switchToTestDatabase();
  const setup = JSON.parse(process.argv[2]) as Setup;
  const organizationId = await getTestOrganizationId();
  const sbuIds = new Map<string, string>();
  for (const name of setup.sbus) {
    const [row] = await getDatabase().insert(sbus).values({ organizationId, name }).returning({ id: sbus.id });
    sbuIds.set(name, row.id);
  }
  const admins = new Map<string, { id: string; organizationId: string }>();
  for (const person of setup.people) {
    const user = await createUser({ name: person.name });
    await getDatabase().update(users).set({ email: person.email }).where(eq(users.id, user.id));
    await getDatabase()
      .insert(sbuMemberships)
      .values({ organizationId, sbuId: sbuIds.get(person.sbu)!, userId: user.id, role: person.admin ? "admin" : "member" });
    if (person.admin) admins.set(person.sbu, user);
  }
  if (setup.space) {
    const admin = await actorFor(admins.get(setup.space.sbu)!);
    const spaceId = await createSpace(getDatabase(), admin, { sbuId: sbuIds.get(setup.space.sbu)!, name: setup.space.name, description: "" });
    for (const grant of setup.space.grants) {
      const [{ version }] = await getDatabase().select({ version: spaces.version }).from(spaces).where(eq(spaces.id, spaceId));
      await setSpaceAccess(getDatabase(), admin, {
        spaceId,
        principal: { type: "sbu", id: sbuIds.get(grant.sbu)! },
        permissions: grant.permissions,
        expectedVersion: version,
      });
    }
    console.log(JSON.stringify({ spaceId }));
  }
  await closeDatabase();
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Unknown error");
  process.exit(1);
});
