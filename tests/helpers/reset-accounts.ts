import { loadLocalEnv, switchToTestDatabase } from "../../src/config/tooling-env";
import { closeDatabase, getDatabase } from "../../src/db";
import { organizationRoleAssignments, organizations } from "../../src/db/schema";

/** Lets another browser test file create its own first administrator. Test database only. */
async function main() {
  loadLocalEnv();
  switchToTestDatabase();
  await getDatabase().delete(organizationRoleAssignments);
  await getDatabase().update(organizations).set({ requireTwoStep: false });
  await closeDatabase();
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Unknown error");
  process.exit(1);
});
