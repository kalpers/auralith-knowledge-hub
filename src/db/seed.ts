import { loadLocalEnv } from "../config/tooling-env";
import { logger } from "../infrastructure/logging/logger";
import { ensureOrganization } from "../modules/organization/ensure-organization";
import { ensurePersonalSpaces } from "../modules/spaces/personal-spaces";
import { closeDatabase, getDatabase } from "./index";

async function main() {
  loadLocalEnv();
  try {
    const { created } = await ensureOrganization(getDatabase());
    await ensurePersonalSpaces(getDatabase());
    logger.info(created ? "Organization created" : "Organization already exists");
  } finally {
    await closeDatabase();
  }
}

main().catch((error: unknown) => {
  logger.error("Seeding failed", { error });
  process.exitCode = 1;
});
