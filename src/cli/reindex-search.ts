import { loadLocalEnv } from "../config/tooling-env";
import { closeDatabase, getDatabase } from "../db";
import { logger } from "../infrastructure/logging/logger";
import { reindexAll } from "../modules/search/entries";

// Builds search for what is stored now. Run once after upgrading to Phase 11; safe to run again (D11).
async function main() {
  loadLocalEnv();
  try {
    const { pages, comments, files } = await reindexAll(getDatabase());
    process.stdout.write(`Search rebuilt: ${pages} pages, ${comments} comments, ${files} files.\n`);
  } finally {
    await closeDatabase();
  }
}

main().catch((error: unknown) => {
  logger.error("Rebuilding search failed", { error });
  process.exitCode = 1;
});
