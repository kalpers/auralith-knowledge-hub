import { z } from "zod";

import type { FileStorageService } from "@/infrastructure/files/file-storage";
import type { OutboxHandlers } from "@/infrastructure/outbox/dispatch-outbox";

/** Only the random key, which nothing uses any more. */
export const fileEventDefinitions = {
  "files.object-released": z.strictObject({ key: z.uuid() }),
};

/**
 * Released bytes stay in storage for a day, so a backup taken meanwhile still finds every file
 * its database dump refers to (Phase 17 C3, D23). Nothing in the app can reach them after release.
 */
export const RELEASE_DELAY_SECONDS = 24 * 60 * 60;

/** Removes stored bytes a day after the transaction that let go of them. */
export function createFileHandlers(storage: FileStorageService): OutboxHandlers {
  return {
    "files.object-released": ({ payload }) => storage.remove(String(payload.key)),
  };
}
