import { getEmailSettings } from "@/config/runtime";
import { getDatabase } from "@/db";
import { createMailer } from "@/infrastructure/email/mailer";
import { getFileStorage } from "@/infrastructure/files/file-storage";
import { deleteExpiredIdempotencyKeys } from "@/infrastructure/idempotency/run-idempotent";
import { logger } from "@/infrastructure/logging/logger";
import { createAccountEmailHandlers } from "@/modules/auth/account-emails";
import { accountEventDefinitions } from "@/modules/auth/account-events";
import { deleteOldSessions } from "@/modules/auth/sessions";
import { createAnnouncementHandlers } from "@/modules/notifications/announce";
import { createNotificationEmailHandlers } from "@/modules/notifications/notification-emails";
import { notificationEventDefinitions } from "@/modules/notifications/notification-events";
import { deleteOldNotifications } from "@/modules/notifications/notifications";
import { createFileHandlers, fileEventDefinitions } from "@/modules/files/file-events";
import { purgeOldFiles } from "@/modules/files/file-trash";
import { removeLeftoverUploads } from "@/modules/files/uploads";
import { deleteOldDiscardedDrafts } from "@/modules/pages/discarded-drafts";
import { purgeOldTrash } from "@/modules/pages/trash";
import { queueVerificationReminders } from "@/modules/pages/verification";
import { purgeDeletingSpaces } from "@/workflows/delete-space";

import { deleteOldDeliveredEvents, dispatchOutbox, type OutboxHandlers } from "./dispatch-outbox";

const POLL_MS = 5_000;
// Notices and file events are delivered by several claims side by side; claims skip each other's
// rows (Phase 18 A3). Email stays one at a time, so a slow mail server isn't asked for more.
const LOCAL_WORKERS = 4;
const CLEANUP_MS = 60 * 60 * 1000;
const REMINDERS_MS = 60 * 60 * 1000;
// Deleted spaces are removed in batches, a minute apart, so other work isn't held up (D4).
const SPACE_DELETION_MS = 60 * 1000;

// Stored on globalThis so dev-server reloads don't start a second worker.
const store = globalThis as typeof globalThis & { scribehallOutboxWorker?: true };

const definitions = {
  ...accountEventDefinitions,
  ...fileEventDefinitions,
  ...notificationEventDefinitions,
};

/** Returns how many events were attempted. */
async function dispatch(handlers: OutboxHandlers): Promise<number> {
  return dispatchOutbox(getDatabase(), definitions, handlers, { events: Object.keys(handlers) });
}

/** Returns whether more may be waiting, so the next run starts at once. */
async function runLocal(): Promise<boolean> {
  const handlers = {
    ...createFileHandlers(getFileStorage()),
    ...createAnnouncementHandlers(getDatabase(), getEmailSettings() !== undefined),
  };
  const counts = await Promise.all(Array.from({ length: LOCAL_WORKERS }, () => dispatch(handlers)));
  return counts.some((count) => count > 0);
}

// With email off, anything already queued waits until it is on again.
async function runAccountEmail(): Promise<void> {
  const settings = getEmailSettings();
  if (settings) await dispatch(createAccountEmailHandlers(getDatabase(), createMailer(settings)));
}

async function runNotificationEmail(): Promise<void> {
  const settings = getEmailSettings();
  if (!settings) return;
  await dispatch(createNotificationEmailHandlers(getDatabase(), createMailer(settings)));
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
  await deleteOldNotifications(database);
}

/**
 * Runs work repeatedly, never overlapping. A failure is logged and the next run goes ahead. Work
 * that says more is waiting runs again at once.
 */
function repeat(name: string, work: () => Promise<boolean | void>, interval: number): void {
  const run = async () => {
    let more = false;
    try {
      more = (await work()) === true;
    } catch (error) {
      logger.error("Background work failed", { event: name, error });
    }
    setTimeout(run, more ? 0 : interval).unref();
  };
  void run();
}

export function startOutboxWorker(): void {
  if (store.scribehallOutboxWorker) return;
  store.scribehallOutboxWorker = true;
  // Separate, so a slow mail server delays neither notices nor password resets.
  repeat("outbox", runLocal, POLL_MS);
  repeat("account-email", runAccountEmail, POLL_MS);
  repeat("notification-email", runNotificationEmail, POLL_MS);
  repeat("cleanup", cleanUp, CLEANUP_MS);
  repeat("verification-reminders", async () => {
    await queueVerificationReminders(getDatabase());
  }, REMINDERS_MS);
  repeat("space-deletion", async () => {
    await purgeDeletingSpaces(getDatabase());
  }, SPACE_DELETION_MS);
}
