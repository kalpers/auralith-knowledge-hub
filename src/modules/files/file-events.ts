import { z } from "zod";

import type { FileStorageService } from "@/infrastructure/files/file-storage";
import type { OutboxHandlers } from "@/infrastructure/outbox/dispatch-outbox";

/** Only the random key, which nothing uses any more. */
export const fileEventDefinitions = {
  "files.object-released": z.strictObject({ key: z.uuid() }),
};

/** Removes stored bytes after the transaction that let go of them. */
export function createFileHandlers(storage: FileStorageService): OutboxHandlers {
  return {
    "files.object-released": ({ payload }) => storage.remove(String(payload.key)),
  };
}
