import { eq } from "drizzle-orm";

import type { Database } from "@/db";
import { organizations } from "@/db/schema";
import { AppError } from "@/infrastructure/errors/app-error";
import { updateVersioned } from "@/infrastructure/transactions/update-versioned";
import { withTransaction } from "@/infrastructure/transactions/with-transaction";
import { writeAuditEvent } from "@/modules/auditing/write-audit-event";
import { requestEmail } from "@/modules/auth/account-events";
import { requirePermission, type Actor } from "@/modules/permissions/authorize";

import { countPeopleWithoutTwoStep } from "./users";

export async function getSettings(database: Database, actor: Actor | null) {
  return withTransaction(database, async (tx) => {
    const { organizationId } = await requirePermission(tx, actor, "organization.manage-settings");
    const [settings] = await tx
      .select({
        name: organizations.name,
        requireTwoStep: organizations.requireTwoStep,
        maxFileMegabytes: organizations.maxFileMegabytes,
        trashDays: organizations.trashDays,
        searchLanguage: organizations.searchLanguage,
        version: organizations.version,
      })
      .from(organizations)
      .where(eq(organizations.id, organizationId));
    return {
      ...settings,
      peopleWithoutTwoStep: await countPeopleWithoutTwoStep(tx, organizationId),
    };
  });
}

/** Requiring two-step applies to existing sessions at once. The admin must have it set up first. */
export async function updateSettings(
  database: Database,
  actor: Actor | null,
  input: {
    name: string;
    requireTwoStep: boolean;
    maxFileMegabytes: number;
    trashDays: number;
    expectedVersion: number;
  },
): Promise<void> {
  await withTransaction(database, async (tx) => {
    const user = await requirePermission(tx, actor, "organization.manage-settings");
    const [current] = await tx
      .select()
      .from(organizations)
      .where(eq(organizations.id, user.organizationId));
    if (input.requireTwoStep && !current.requireTwoStep && !user.hasTwoStep) {
      throw new AppError("conflict");
    }
    await updateVersioned(
      tx,
      organizations,
      { id: user.organizationId, expectedVersion: input.expectedVersion },
      {
        name: input.name,
        requireTwoStep: input.requireTwoStep,
        maxFileMegabytes: input.maxFileMegabytes,
        trashDays: input.trashDays,
      },
    );

    const changes = [
      input.name !== current.name && ("organization.name-changed" as const),
      input.requireTwoStep !== current.requireTwoStep &&
        (input.requireTwoStep
          ? ("organization.two-step-required" as const)
          : ("organization.two-step-optional" as const)),
    ];
    for (const event of changes) {
      if (!event) continue;
      await writeAuditEvent(tx, {
        organizationId: user.organizationId,
        event,
        actor: { type: "user", userId: user.id },
        target: { type: "organization", id: user.organizationId },
        details: {},
        requestId: actor!.requestId,
      });
    }
    if (input.maxFileMegabytes !== current.maxFileMegabytes) {
      await writeAuditEvent(tx, {
        organizationId: user.organizationId,
        event: "organization.file-limit-changed",
        actor: { type: "user", userId: user.id },
        target: { type: "organization", id: user.organizationId },
        details: { megabytes: input.maxFileMegabytes },
        requestId: actor!.requestId,
      });
    }
    if (input.trashDays !== current.trashDays) {
      await writeAuditEvent(tx, {
        organizationId: user.organizationId,
        event: "organization.trash-days-changed",
        actor: { type: "user", userId: user.id },
        target: { type: "organization", id: user.organizationId },
        details: { days: input.trashDays },
        requestId: actor!.requestId,
      });
    }
  });
}

/** Sends a test email to the admin who asked. */
export async function sendTestEmail(
  database: Database,
  actor: Actor | null,
  emailEnabled: boolean,
): Promise<void> {
  await withTransaction(database, async (tx) => {
    const user = await requirePermission(tx, actor, "organization.manage-settings");
    if (!emailEnabled) throw new AppError("conflict");
    await requestEmail(tx, "account.test-email-requested", user);
  });
}
