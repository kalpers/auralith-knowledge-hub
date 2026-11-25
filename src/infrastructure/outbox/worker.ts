import { getEmailSettings } from "@/config/runtime";
import { getDatabase } from "@/db";
import { createMailer } from "@/infrastructure/email/mailer";
import { getFileStorage } from "@/infrastructure/files/file-storage";
import { deleteExpiredIdempotencyKeys } from "@/infrastructure/idempotency/run-idempotent";
import { logger } from "@/infrastructure/logging/logger";
import { createAccountEmailHandlers } from "@/modules/auth/account-emails";
import { accountEventDefinitions } from "@/modules/auth/account-events";
import { deleteOldSessions } from "@/modules/auth/sessions";
import { createFileHandlers, fileEventDefinitions } from "@/modules/files/file-events";
import { purgeOldFiles } from "@/modules/files/file-trash";
import { removeLeftoverUploads } from "@/modules/files/uploads";
import { deleteOldDiscardedDrafts } from "@/modules/pages/discarded-drafts";
import { purgeOldTrash } from "@/modules/pages/trash";

import { deleteOldDeliveredEvents, dispatchOutbox } from "./dispatch-outbox";

const POLL_MS = 5_000;
const CLEANUP_MS = 60 * 60 * 1000;

// Stored on globalThis so dev-server reloads don't start a second worker.
const store = globalThis as typeof globalThis & { scribehallOutboxWorker?: true };

async function runOnce(): Promise<void> {
  const settings = getEmailSettings();
  const database = getDatabase();
  const handlers = {
    ...createFileHandlers(getFileStorage()),
    // With email off, anything already queued waits until it is on again.
    ...(settings && createAccountEmailHandlers(database, createMailer(settings))),
  };
  await dispatchOutbox(
    database,
    { ...accountEventDefinitions, ...fileEventDefinitions },
    handlers,
    { events: Object.keys(handlers) },
  );
}

async function cleanUp(): Promise<void> {
  const database = getDatabase();
  await deleteOldDeliveredEvents(database);
  await deleteExpiredIdempotencyKeys(database);
  await deleteOldSessions(database);
  await purgeOldTrash(database);
  await deleteOldDiscardedDrafts(database);
  await purgeOldFiles(database);
  await removeLeftoverUploads(database);
}

/** Runs work repeatedly, never overlapping. A failure is logged and the next run goes ahead. */
function repeat(name: string, work: () => Promise<void>, interval: number): void {
  const run = async () => {
    try {
      await work();
    } catch (error) {
      logger.error("Background work failed", { event: name, error });
    }
    setTimeout(run, interval).unref();
  };
  void run();
}

export function startOutboxWorker(): void {
  if (store.scribehallOutboxWorker) return;
  store.scribehallOutboxWorker = true;
  repeat("outbox", runOnce, POLL_MS);
  repeat("cleanup", cleanUp, CLEANUP_MS);
}
