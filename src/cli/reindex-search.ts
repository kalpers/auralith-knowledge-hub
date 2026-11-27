import { loadLocalEnv } from "../config/tooling-env";
import { closeDatabase, getDatabase } from "../db";
import { logger } from "../infrastructure/logging/logger";
import { rebuildAllTasks } from "../modules/pages/tasks";
import { reindexAll } from "../modules/search/entries";

// Builds search and My tasks from what is stored now. Run once after upgrading to Phase 11 or 13;
// safe to run again (Phase 11 D11, Phase 13 D8).
async function main() {
  loadLocalEnv();
  try {
    const { pages, comments, files } = await reindexAll(getDatabase());
    process.stdout.write(`Search rebuilt: ${pages} pages, ${comments} comments, ${files} files.\n`);
    const tasks = await rebuildAllTasks(getDatabase());
    process.stdout.write(`Tasks rebuilt for ${tasks} pages.\n`);
  } finally {
    await closeDatabase();
  }
}

main().catch((error: unknown) => {
  logger.error("Rebuilding search failed", { error });
  process.exitCode = 1;
});
