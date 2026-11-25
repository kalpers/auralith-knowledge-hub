"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { getDatabase } from "@/db";
import type { ActionState } from "@/http/action-state";
import { runAction, text } from "@/http/run-action";
import { nameInput } from "@/modules/organization/user-input";
import { GRANTABLE_PERMISSIONS } from "@/modules/permissions/space-permissions";
import { createSpace, setSpaceAccess, updateSpace } from "@/modules/spaces/spaces";

const id = (form: FormData, name: string) => z.uuid().parse(text(form, name));
const version = (form: FormData) => z.coerce.number().int().positive().parse(text(form, "version"));
/** Plain text, with line breaks allowed. */
const description = (form: FormData) =>
  z
    .string()
    .trim()
    .max(1000)
    .regex(/^[\P{C}\r\n\t]*$/u)
    .parse(text(form, "description"));
const changed = {
  conflict: "This name is in use, or the space was changed elsewhere. Reload and try again.",
};

const principal = z.discriminatedUnion("type", [
  z.object({ type: z.literal("user"), id: z.uuid() }),
  z.object({ type: z.literal("group"), id: z.uuid() }),
  z.object({ type: z.literal("sbu"), id: z.uuid() }),
  z.object({ type: z.literal("everyone") }),
]);

function refresh(): void {
  revalidatePath("/", "layout");
}

export async function createSpaceAction(_previous: ActionState, form: FormData) {
  return runAction(async (actor) => {
    await createSpace(getDatabase(), actor, {
      sbuId: id(form, "sbuId"),
      name: nameInput.parse(text(form, "name")),
      description: description(form),
    });
    refresh();
    return { message: "Space created." };
  }, changed);
}

export async function updateSpaceAction(_previous: ActionState, form: FormData) {
  return runAction(async (actor) => {
    await updateSpace(getDatabase(), actor, {
      spaceId: id(form, "spaceId"),
      name: form.has("name") ? nameInput.parse(text(form, "name")) : undefined,
      description: description(form),
      expectedVersion: version(form),
    });
    refresh();
    return { message: "Saved." };
  }, changed);
}

export async function setSpaceAccessAction(_previous: ActionState, form: FormData) {
  return runAction(
    async (actor) => {
      const [type, principalId] = text(form, "principal").split(":");
      await setSpaceAccess(getDatabase(), actor, {
        spaceId: id(form, "spaceId"),
        principal: principal.parse({ type, id: principalId }),
        permissions: z
          .array(z.enum(GRANTABLE_PERMISSIONS))
          .parse(form.getAll("permission")),
        expectedVersion: version(form),
      });
      refresh();
      return { message: "Access saved." };
    },
    {
      ...changed,
      validation_failed:
        "That access isn't allowed here. View is always needed, and other SBUs can have view, view and comment, or view, comment and edit.",
      not_found: "Not found or no access.",
    },
  );
}
