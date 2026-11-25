"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { getDatabase } from "@/db";
import type { ActionState } from "@/http/action-state";
import { runAction, text } from "@/http/run-action";
import { storeOpenDraft } from "@/modules/collaboration/store-open-draft";
import { pagePath } from "@/modules/pages/page-path";
import { removeVersions } from "@/modules/versions/removal";
import { REMOVAL_REASONS } from "@/modules/versions/removal-reasons";
import { previewRestore, restoreVersion } from "@/modules/versions/restore";

const number = z.int().positive().max(1_000_000_000);
const noteInput = z
  .string()
  .trim()
  .max(500)
  .regex(/^[\P{C}\r\n\t]*$/u);
const versionInput = z.object({ pageId: z.uuid(), number });

/** Also has what editors have typed stored, so that everyone is named. */
export async function previewRestoreAction(input: unknown) {
  return runAction(
    async (actor) => {
      const preview = versionInput.parse(input);
      await storeOpenDraft(getDatabase(), actor, preview.pageId);
      const { people, ...lost } = await previewRestore(getDatabase(), actor, preview);
      return { message: "", people, lost };
    },
    { conflict: "This is the current version." },
  );
}

const restoreInput = versionInput.extend({
  note: noteInput,
  confirmedUserIds: z.array(z.uuid()).max(1000),
  key: z.string().min(16).max(100),
});

export async function restoreVersionAction(input: unknown) {
  return runAction(
    async (actor) => {
      const { note, ...restore } = restoreInput.parse(input);
      await storeOpenDraft(getDatabase(), actor, restore.pageId);
      const { path } = await restoreVersion(getDatabase(), actor, {
        ...restore,
        note: note || null,
      });
      revalidatePath("/spaces", "layout");
      return { message: "Restored.", path: pagePath(path) };
    },
    { conflict: "Not restored. Someone else changed the page or its draft. Try again." },
  );
}

const removalInput = z.object({
  pageId: z.uuid(),
  numbers: z.array(z.coerce.number().pipe(number)).min(1).max(50),
  reason: z.enum(REMOVAL_REASONS),
  note: noteInput,
  deleteDiscarded: z.boolean(),
  fileVersionIds: z.array(z.uuid()).max(5000),
  sure: z.literal("on"),
});

export async function removeVersionsAction(_previous: ActionState, form: FormData) {
  return runAction(
    async (actor) => {
      const { note, ...removal } = removalInput.parse({
        pageId: text(form, "pageId"),
        numbers: form.getAll("number"),
        reason: text(form, "reason"),
        note: text(form, "note"),
        deleteDiscarded: text(form, "deleteDiscarded") === "on",
        fileVersionIds: form.getAll("fileVersionId"),
        sure: text(form, "sure"),
      });
      await removeVersions(getDatabase(), actor, { ...removal, note: note || null });
      // Not refreshed here: what this screen shows no longer exists.
      return { message: "Removed.", path: z.string().startsWith("/spaces/").parse(text(form, "path")) };
    },
    {
      conflict: "Not removed. Something changed, or a chosen file is in use now. Reload and try again.",
      validation_failed: "Choose a reason and confirm, with a note of up to 500 characters.",
    },
  );
}
