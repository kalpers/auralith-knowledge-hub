import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";

import { loadLocalEnv, switchToTestDatabase } from "../../src/config/tooling-env";
import { closeDatabase, getDatabase } from "../../src/db";
import { users } from "../../src/db/schema";
import { createSbuRow, createSpaceRow } from "./spaces";

/** Makes an SBU with one space, with the person given as its admin. Prints their IDs. Tests only. */
async function main() {
  loadLocalEnv();
  switchToTestDatabase();
  const [user] = await getDatabase().select().from(users).where(eq(users.email, process.argv[2]));
  const sbu = await createSbuRow([], [user]);
  const space = await createSpaceRow(sbu.id);
  console.log(JSON.stringify({ sbuId: sbu.id, spaceId: space.id, userId: user.id, tag: randomUUID() }));
  await closeDatabase();
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Unknown error");
  process.exit(1);
});
