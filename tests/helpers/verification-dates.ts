import { eq } from "drizzle-orm";

import { loadLocalEnv, switchToTestDatabase } from "../../src/config/tooling-env";
import { closeDatabase, getDatabase } from "../../src/db";
import { pages } from "../../src/db/schema";
import { queueVerificationReminders } from "../../src/modules/pages/verification";
import { addDays, utcToday } from "../../src/modules/pages/verification-rules";

/**
 * Moves the valid-to date of the page with this title, days from today, then queues reminders as
 * the hourly work does. Test database only.
 */
async function main() {
  const [title, days] = process.argv.slice(2);
  loadLocalEnv();
  switchToTestDatabase();
  await getDatabase()
    .update(pages)
    .set({ validUntil: addDays(utcToday(), Number(days)) })
    .where(eq(pages.title, title));
  await queueVerificationReminders(getDatabase());
  await closeDatabase();
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Unknown error");
  process.exit(1);
});
